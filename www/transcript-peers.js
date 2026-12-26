'use strict';

const transcriptionEngines = new Set(Array.from(document.querySelectorAll('input[name="transcription-engine"]'), input => input.value));

function selectedTranscriptionEngine() {
	const engine = localStorage.getItem('astra-talk-transcription-engine');
	if (engine === null) return 'notetakers';
	if (engine === 'parakeet-tdt-0.6b-v3-redux') return 'parakeet-tdt-0.6b-v3';
	return transcriptionEngines.has(engine) ? engine : 'web-speech';
}

// Only this page session remembers failed attempts. A settings change starts a fresh pass.
let transcriptionSession;

function selectTranscriptionEngine(engine) {
	localStorage.setItem('astra-talk-transcription-engine', engine);
	document.querySelector(`input[name="transcription-engine"][value="${engine}"]`).checked = true;
	restartTranscriptions();
}

function handleNoteTakersFailure() {
	if (selectedTranscriptionEngine() !== 'notetakers') return;
	const mobile = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
		(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	if (mobile) return;
	selectTranscriptionEngine('web-speech');
	trigger_warning('NoteTakers failed. Your transcription setting changed to Web Speech API.', true);
}

function restartTranscriptions() {
	transcriptionSession = { jobs: new Set(), failed: new Set() };
	const engine = selectedTranscriptionEngine();
	document.getElementById('notetakers-info').hidden = engine !== 'notetakers';
	if (typeof parakeet !== 'undefined') {
		parakeet.activate(engine);
		if (engine === parakeet.engine && !parakeet.ready) return;
	}
	scanTranscriptions();
}

function createTranscriptionEntry(message, state, text, peerId = message.peerId, attempt = null) {
	const previous = message.transcriptionHistory?.at(-1);
	const id = crypto.randomUUID();
	const time = previous ? Math.max(Date.now(), Date.parse(previous.createdAt) + 1) : Date.now();
	return {
		id, peerId, attemptId: attempt ? attempt.id : id, createdAt: new Date(time).toISOString(),
		engine: attempt ? attempt.engine : selectedTranscriptionEngine(), state, text
	};
}

// Older browsers can ignore the audio track and open the microphone.
const chromiumSpeechVersion = Number(/(?:Chrome|Chromium)\/(\d+)/.exec(navigator.userAgent)?.[1]);
function trackRecognition(engine) {
	if (engine !== 'web-speech' || !(chromiumSpeechVersion >= 135)) return null;
	return window.SpeechRecognition || window.webkitSpeechRecognition;
}

function transcriptionTask(message, self) {
	const events = message?.transcriptionHistory;
	if (!Array.isArray(events) || !events.length || message.deleted || message.role !== 'user' ||
		!/^[a-f\d-]{36}$/i.test(message.id) || !['wav', 'webm', 'ogg', 'm4a'].includes(message.audioExtension) ||
		events.some(event => event.state === 'complete')) return null;

	const engine = selectedTranscriptionEngine();
	const preference = document.getElementById('chat-language').value;
	const language = preference && preference !== 'auto' ? preference :
		(engine === 'notetakers' ? 'auto' : navigator.language);
	const task = { engine, language };
	const local = typeof parakeet !== 'undefined' && engine === parakeet.engine;
	const latest = events.findLast(event => (event.peerId ?? message.peerId) === self);
	if (local && !parakeet.ready) {
		// Loading is not a failed attempt. Only close our own queued recordings on setup failure.
		if (!parakeet.failure || message.peerId !== self || latest?.state !== 'queued' || latest.engine !== engine) return null;
		return { ...task, pending: latest, failure: parakeet.failure };
	}
	const available = local || engine === 'notetakers' || trackRecognition(engine);
	if (latest?.state === 'queued') {
		if (latest.engine === engine) return { ...task, pending: latest };
		if (available) return task;
		if (message.peerId === self) return { ...task, pending: latest };
	}
	if (!available) return null;
	const senderFailed = events.some(event => (event.peerId ?? message.peerId) === message.peerId &&
		(event.state === 'unsupported' || event.state === 'failed'));
	return senderFailed ? task : null;
}

async function scanTranscriptions() {
	try {
		const self = await localPeerId;
		for (const today of await getStoredChatSessionIds()) {
			const path = getChatSessionJsonStorageKey(today);
			try {
				const stored = await getStorageData(path);
				const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
				if (!currentMembers(history, [], self).has(self)) continue;
				for (const message of history) queueTranscription(today, message, self);
			} catch (error) {
				trigger_error(`${path}: ${formatOriginalError(error)}`);
			}
		}
	} catch (error) {
		trigger_error(error);
	}
}

window.addEventListener('storage', event => {
	if (transcriptionSession && event.key === 'astra-talk-transcription-engine') {
		selectTranscriptionEngine(selectedTranscriptionEngine());
	}
});

voiceOutput.addEventListener('statechange', () => {
	if (transcriptionSession && voiceOutput.state === 'running') scanTranscriptions();
});

// History and the recording can arrive in either order.
document.addEventListener('channel-file-saved', async ({ detail: { today, path } }) => {
	const match = /^\.skia\/transcription\/([a-f0-9]{64})\/([a-f\d-]{36})\.(?:webm|ogg|m4a|wav)$/i.exec(path);
	if (!match || match[1] !== channelFileId(today)) return;
	try {
		const stored = await getStorageData(getChatSessionJsonStorageKey(today));
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
		queueTranscription(today, history.find(message => message.id === match[2]), await localPeerId);
	} catch (error) {
		trigger_error(`${path}: ${formatOriginalError(error)}`);
	}
});

function queueTranscription(today, message, self) {
	const task = transcriptionTask(message, self);
	if (!task) return;
	if (!transcriptionSession) return;
	const useNoteTakers = task.engine === 'notetakers';
	const useParakeet = typeof parakeet !== 'undefined' && task.engine === parakeet.engine;
	const Recognition = trackRecognition(task.engine);
	if (Recognition && voiceOutput.state !== 'running') return;
	if (!useNoteTakers && !useParakeet && !Recognition && message.peerId !== self) return;
	const session = transcriptionSession;
	const key = today + ':' + message.id + ':' + task.engine;
	if (session.jobs.has(key) || session.failed.has(key)) return;
	session.jobs.add(key);
	// Recheck after waiting for the local audio queue, including jobs in other tabs.
	navigator.locks.request('astra-talk-web-speech', async () => {
		if (session !== transcriptionSession) return;
		const stored = await getStorageData(getChatSessionJsonStorageKey(today));
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
		if (!currentMembers(history, [], self).has(self)) return;
		const current = history.find(entry => entry.id === message.id);
		const next = transcriptionTask(current, self);
		if (!next || next.engine !== task.engine || current.peerId !== message.peerId ||
			current.audioSha256 !== message.audioSha256 || current.audioExtension !== message.audioExtension) return;
		let pending = next.pending;
		let state = 'unsupported';
		let text = 'The sender’s device does not support transcription.';
		let requestedNoteTakers = false;
		if (session !== transcriptionSession) return;
		if (next.failure) {
			state = 'failed';
			text = next.failure;
			session.failed.add(key);
		} else if (useNoteTakers || useParakeet || Recognition) {
			if (Recognition && voiceOutput.state !== 'running') return;
			const path = `.skia/transcription/${channelFileId(today)}/${message.id}.${current.audioExtension}`;
			if (message.peerId !== self && !await hasStoredFile(path)) return;
			if (!pending) {
				const { added } = await syncConversation(today, [], records => {
					const entry = records.find(item => item.id === message.id);
					const taskNow = transcriptionTask(entry, self);
					if (!taskNow || taskNow.pending || taskNow.engine !== task.engine ||
						entry.audioSha256 !== current.audioSha256 || !currentMembers(records, [], self).has(self)) return [];
					pending = createTranscriptionEntry(entry, 'queued', 'Transcribing…', self);
					return [{ ...entry, transcriptionHistory: [pending] }];
				});
				if (!added.length) return;
				if (today === activeChatSessionId) reloadChatFromStorage().catch(error => trigger_error(error));
			}
			try {
				const audio = await getStorageData(path);
				if (!(audio instanceof Blob)) throw new Error('Recording unavailable: ' + message.id);
				if (session !== transcriptionSession || selectedTranscriptionEngine() !== task.engine) return;
				requestedNoteTakers = useNoteTakers;
				if (useParakeet) text = await parakeet.transcribe(audio, next.language);
				else if (useNoteTakers) text = await transcribeWithNoteTakers(audio, current.audioExtension, next.language);
				else text = await transcribeStoredAudio(audio, Recognition, next.language);
				state = 'complete';
			} catch (error) {
				if (useParakeet && session !== transcriptionSession) return;
				session.failed.add(key);
				state = 'failed';
				text = formatOriginalError(error);
				trigger_error(text);
			}
		}
		const { added } = await syncConversation(today, [], records => {
			const entry = records.find(item => item.id === message.id);
			if (!entry || entry.deleted || entry.peerId !== current.peerId || entry.audioSha256 !== current.audioSha256 ||
				!currentMembers(records, [], self).has(self)) return [];
			const attempt = entry.transcriptionHistory?.filter(event => event.attemptId === pending.id);
			if (attempt?.length !== 1 || attempt[0].id !== pending.id) return [];
			const result = createTranscriptionEntry(entry, state, text, self, pending);
			return [{ ...entry, transcriptionHistory: [result] }];
		}).finally(() => {
			if (requestedNoteTakers && state === 'failed' && session === transcriptionSession) {
				try { handleNoteTakersFailure(); }
				catch (error) { trigger_error(error); }
			}
		});
		if (!added.length) return;
		document.dispatchEvent(new CustomEvent('send-group-message', {
			detail: { type: 'history-updated', today }
		}));
		if (today === activeChatSessionId) reloadChatFromStorage().catch(error => trigger_error(error));
	}).catch(error => trigger_error(`${key}: ${formatOriginalError(error)}`))
		.finally(() => session.jobs.delete(key));
}

async function transcribeWithNoteTakers(audio, extension, language) {
	const form = new FormData();
	form.append('file', audio, 'recording.' + extension);
	const code = language.split('-')[0];
	if (code !== 'auto') form.append('language', code);
	console.info(`[Transcription] NoteTakers | requestedLanguage=${code}`);
	const response = await fetch('https://notetakers.vipresearch.ca/stt/v1/transcribe', {
		method: 'POST', body: form, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(180000)
	});
	const body = await response.text();
	if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}\n${body}`);
	const result = JSON.parse(body);
	if (result.success !== true || typeof result.text !== 'string' || !result.text.trim()) {
		throw new Error(body || 'NoteTakers returned an empty response.');
	}
	console.info(`[Transcription] NoteTakers | requestedLanguage=${code} | returnedLanguage=${result.language ?? ''}`);
	return result.text.trim();
}

async function transcribeStoredAudio(audio, Recognition, language) {
	const signal = AbortSignal.timeout(180000);
	if (voiceOutput.state !== 'running') {
		let resumeTimer;
		try {
			await Promise.race([voiceOutput.resume(), new Promise((_, reject) => {
				resumeTimer = setTimeout(() => reject(new Error('Enable audio playback on this device to use the Web Speech API.')), 5000);
			})]);
		} finally { clearTimeout(resumeTimer); }
	}
	const buffer = await voiceOutput.decodeAudioData(await audio.arrayBuffer());
	signal.throwIfAborted();
	const recognition = new Recognition();
	const source = voiceOutput.createBufferSource();
	source.buffer = buffer;
	const output = voiceOutput.createMediaStreamDestination();
	const [track] = output.stream.getAudioTracks();
	let timer, stopTimer, finishedAudio = false;
	let abort;
	try {
		source.connect(output);
		recognition.lang = language;
		recognition.continuous = true;
		return await new Promise((resolve, reject) => {
			let transcript = '';
			abort = () => reject(signal.reason);
			signal.addEventListener('abort', abort, { once: true });
			recognition.onresult = event => {
				transcript = Array.from(event.results).filter(result => result.isFinal)
					.map(result => result[0].transcript.trim()).join(' ').trim();
			};
			recognition.onerror = event => reject(new Error([event.error, event.message].filter(Boolean).join(': ')));
			recognition.onend = () => {
				if (!finishedAudio) reject(new Error('Speech recognition ended before the recording finished.'));
				else if (!transcript) reject(new Error('Speech recognition returned no transcript.'));
				else resolve(transcript);
			};
			source.onended = () => {
				finishedAudio = true;
				stopTimer = setTimeout(() => {
					try { recognition.stop(); }
					catch (error) { reject(error); }
				}, 350);
			};
			recognition.onstart = () => {
				try { source.start(); }
				catch (error) { reject(error); }
			};
			timer = setTimeout(() => reject(new Error('Speech recognition timed out.')), buffer.duration * 1000 + 30000);
			recognition.start(track);
		});
	} finally {
		clearTimeout(timer);
		clearTimeout(stopTimer);
		if (abort) signal.removeEventListener('abort', abort);
		recognition.onstart = recognition.onerror = recognition.onend = recognition.onresult = null;
		source.onended = null;
		try { recognition.abort(); }
		catch (error) { trigger_error(error); }
		finally {
			source.disconnect();
			track.stop();
		}
	}
}
