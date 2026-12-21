const channelPlayer = document.getElementById('channel-audio-player');
const clockLog = document.getElementById('channel-clock-log');
document.getElementById('copy-channel-clock').onclick = async () => {
	if (clockLog.hidden) {
		trigger_notice('On desktop, open Developer Tools (F12) and select Console to view and copy logs.');
		return;
	}
	try {
		await navigator.clipboard.writeText(clockLog.value);
		trigger_correct('Console logs copied.');
	} catch {
		clockLog.focus();
		clockLog.select();
		trigger_warning('Use Copy to copy the selected logs.');
	}
};
console.log(`[Channel audio] Initializing | browser=${navigator.userAgent}`);
const voiceOutput = new AudioContext();
const channelOutput = voiceOutput.createMediaStreamDestination();
voiceOutput.addEventListener('statechange', () => console.log(`[Channel audio] context=${voiceOutput.state}`));
for (const event of ['play', 'playing', 'waiting', 'pause', 'error']) {
	channelPlayer.addEventListener(event, () => console.log(`[Channel audio] ${event} | time=${channelPlayer.currentTime.toFixed(3)}s | ready=${channelPlayer.readyState} | context=${voiceOutput.state} | error=${channelPlayer.error?.message || 'none'}`));
}
let channelPaused = false;
const channelMime = 'audio/webm;codecs=opus';
const modeSelect = document.getElementById('channel-playback-mode');
const supportsMedia = window.MediaRecorder?.isTypeSupported(channelMime) && window.MediaSource?.isTypeSupported(channelMime);
for (const option of modeSelect.options) {
	if (option.value === 'background') option.disabled = !channelPlayer.canPlayType(channelMime);
	else option.disabled = option.value !== 'direct' && !supportsMedia;
}
const savedMode = localStorage.getItem('astra-channel-playback');
if (Array.from(modeSelect.options).some(option => option.value === savedMode && !option.disabled)) {
	modeSelect.value = savedMode;
} else if (modeSelect.selectedOptions[0]?.disabled) {
	modeSelect.value = 'direct';
}
modeSelect.onchange = () => {
	localStorage.setItem('astra-channel-playback', modeSelect.value);
	location.reload();
};
if (modeSelect.value === 'media' || modeSelect.value === 'hybrid') {
	const hybrid = modeSelect.value === 'hybrid';
	const recorderInput = hybrid ? voiceOutput.createMediaStreamDestination() : channelOutput;
	// In hybrid mode only optional channel sounds use this output; peer voice plays directly.
	const channelSounds = hybrid ? voiceOutput.createGain() : null;
	function syncChannelSounds() {
		channelSounds.gain.value = channelPlayer.paused || channelPlayer.muted ? 0 : channelPlayer.volume;
	}
	if (channelSounds) {
		voiceOutput.createMediaStreamSource(channelOutput.stream).connect(channelSounds);
		channelSounds.connect(voiceOutput.destination);
		syncChannelSounds();
		for (const event of ['play', 'pause', 'volumechange']) channelPlayer.addEventListener(event, syncChannelSounds);
	}
	const media = new MediaSource();
	const sampleButton = document.getElementById('channel-sample-test');
	const captureSample = sessionStorage.getItem('astra-channel-sample') === 'once';
	sessionStorage.removeItem('astra-channel-sample');
	sampleButton.hidden = hybrid;
	sampleButton.disabled = captureSample;
	sampleButton.onclick = () => {
		sessionStorage.setItem('astra-channel-sample', 'once');
		location.reload();
	};
	console.log('[Channel audio] MediaSource selected, waiting for sourceopen');
	const url = URL.createObjectURL(media);
	const silence = voiceOutput.createConstantSource();
	silence.offset.value = 0;
	silence.connect(recorderInput);
	silence.start();
	let quietBeepTimer;
	if (hybrid) {
		quietBeepTimer = setInterval(() => {
			if (channelPlayer.paused || voiceOutput.state !== 'running') return;
			const start = voiceOutput.currentTime;
			const tone = voiceOutput.createOscillator();
			const level = voiceOutput.createGain();
			tone.frequency.value = 660;
			level.gain.setValueAtTime(0, start);
			level.gain.linearRampToValueAtTime(0.00001, start + 0.005);
			level.gain.linearRampToValueAtTime(0, start + 0.04);
			tone.connect(level);
			level.connect(recorderInput);
			tone.onended = () => {
				tone.disconnect();
				level.disconnect();
			};
			tone.start(start);
			tone.stop(start + 0.04);
		}, 25000);
	}
	let recorder;
	let failed = false;
	function restoreDirectAudio(error) {
		if (failed) return;
		failed = true;
		console.warn(`[Channel audio] MediaSource fallback: ${error?.message || error?.type || error}`);
		const resume = !channelPaused;
		channelPlayer.removeEventListener('error', restoreDirectAudio);
		if (recorder && recorder.state !== 'inactive') recorder.stop();
		silence.stop();
		clearInterval(quietBeepTimer);
		silence.disconnect();
		if (channelSounds) {
			channelSounds.disconnect();
			for (const event of ['play', 'pause', 'volumechange']) channelPlayer.removeEventListener(event, syncChannelSounds);
		}
		channelPlayer.removeAttribute('src');
		channelPlayer.srcObject = channelOutput.stream;
		URL.revokeObjectURL(url);
		if (resume) channelPlayer.play().catch(() => {});
	}
	channelPlayer.addEventListener('error', restoreDirectAudio);
	media.addEventListener('sourceopen', () => {
		try {
			const buffer = media.addSourceBuffer(channelMime);
			// ΤΕΣΤ: Κάθε WebM cluster τοποθετείται σύμφωνα με τα αρχικά timestamps του.
			buffer.mode = 'segments';
			channelPlayer.addEventListener('waiting', () => {
				const ranges = channelPlayer.buffered;
				const position = channelPlayer.currentTime;
				let ahead = 0;
				let next = 'none';
				for (let i = 0; i < ranges.length; i++) {
					if (ranges.start(i) > position) {
						next = ranges.start(i).toFixed(3);
						break;
					}
					if (position < ranges.end(i)) ahead = ranges.end(i) - position;
				}
				console.log(`[Channel buffer] waiting | time=${position.toFixed(3)}s | contiguousAhead=${ahead.toFixed(3)}s | nextRangeStart=${next} | ranges=${ranges.length}`);
			});
			let lastSample;
			channelPlayer.addEventListener('seeking', () => {
				console.warn(`[Channel clock] Seek | player=${channelPlayer.currentTime.toFixed(3)}s`);
				lastSample = undefined;
			});
			channelPlayer.addEventListener('playing', () => { lastSample = undefined; });
			buffer.addEventListener('updateend', () => {
				if (channelPlayer.paused || !buffer.buffered.length) return;
				const now = performance.now() / 1000;
				if (lastSample && now - lastSample.now < 5) return;
				const player = channelPlayer.currentTime;
				const end = buffer.buffered.end(buffer.buffered.length - 1);
				const audio = voiceOutput.currentTime;
				if (lastSample) {
					console.log(`[Channel clock] wall=${(now - lastSample.now).toFixed(3)}s | player=${(player - lastSample.player).toFixed(3)}s | encoded=${(end - lastSample.end).toFixed(3)}s | audioContext=${(audio - lastSample.audio).toFixed(3)}s | bufferAhead=${(end - player).toFixed(3)}s | playbackRate=${channelPlayer.playbackRate}`);
				}
				lastSample = { now, player, end, audio };
			});
			const pending = [];
			let reading = false;
			async function appendNext() {
				if (failed || reading || buffer.updating || !pending.length) return;
				reading = true;
				try {
					if (buffer.buffered.length) {
						const end = buffer.buffered.end(buffer.buffered.length - 1);
						const retainFrom = (channelPlayer.paused ? end : Math.min(end, channelPlayer.currentTime)) - 10;
						if (retainFrom - buffer.buffered.start(0) > 20) {
							buffer.remove(0, retainFrom);
							return;
						}
					}
					const bytes = await pending.shift().arrayBuffer();
					if (!failed) buffer.appendBuffer(bytes);
				} catch (error) {
					restoreDirectAudio(error);
				} finally {
					reading = false;
				}
			}
			buffer.addEventListener('updateend', appendNext);
			buffer.addEventListener('error', restoreDirectAudio);
			recorder = new MediaRecorder(recorderInput.stream, { mimeType: channelMime });
			const sampleChunks = [];
			// ΤΕΣΤ: Διάβασε τα όρια EBML χωρίς αναζήτηση υπογραφών μέσα στα πακέτα Opus.
			let remainder = new Uint8Array();
			let clusterParts = [];
			let clusterStarted;
			// Chrome MediaRecorder writes one Opus track with millisecond WebM timestamps.
			let opusTimeMs = 0;
			let clusterTimeMs = 0;
			let originalClusterMs = 0;
			let nextClockReport = 5000;
			let clusterTimer;
			let splitCluster = false;
			let input = Promise.resolve();
			function flushCluster() {
				clearTimeout(clusterTimer);
				if (!clusterParts.length || failed) return;
				pending.push(new Blob(clusterParts));
				clusterParts = [];
				appendNext();
			}
			function groupWebM(bytes) {
				const chunk = new Uint8Array(remainder.length + bytes.byteLength);
				chunk.set(remainder);
				chunk.set(new Uint8Array(bytes), remainder.length);
				let offset = 0;
				while (offset < chunk.length) {
					const idWidth = Math.clz32(chunk[offset]) - 23;
					if (idWidth > 4) throw new Error('Invalid WebM element ID');
					const sizeOffset = offset + idWidth;
					if (sizeOffset >= chunk.length) break;
					const width = Math.clz32(chunk[sizeOffset]) - 23;
					if (width > 8) throw new Error('Invalid WebM element size');
					const headerEnd = sizeOffset + width;
					if (headerEnd > chunk.length) break;
					let id = 0;
					for (let i = offset; i < sizeOffset; i++) id = id * 256 + chunk[i];
					let size = chunk[sizeOffset] & (255 >> width);
					for (let i = sizeOffset + 1; i < headerEnd; i++) size = size * 256 + chunk[i];
					const cluster = id === 0x1f43b675;
					const container = cluster || id === 0x18538067;
					const end = container ? headerEnd : headerEnd + size;
					if (end > chunk.length) break;
					if (cluster) {
						flushCluster();
						const now = performance.now();
						clusterStarted = now;
						splitCluster = false;
						clusterTimer = setTimeout(() => {
							splitCluster = true;
							flushCluster();
						}, 500);
					}
					if (id === 0xe7) {
						originalClusterMs = 0;
						for (let i = headerEnd; i < end; i++) originalClusterMs = originalClusterMs * 256 + chunk[i];
						clusterTimeMs = Math.min(Math.round(opusTimeMs), 256 ** size - 1);
						let value = clusterTimeMs;
						for (let i = end - 1; i >= headerEnd; i--) {
							chunk[i] = value % 256;
							value = Math.floor(value / 256);
						}
					}
					if (id === 0xa3 && size >= 5) {
						if (chunk[headerEnd] !== 0x81 || (chunk[headerEnd + 3] & 6)) throw new Error('Unsupported Opus block layout');
						const view = new DataView(chunk.buffer);
						const originalMs = originalClusterMs + view.getInt16(headerEnd + 1);
						const relativeMs = Math.round(opusTimeMs) - clusterTimeMs;
						if (relativeMs > 32767) throw new Error('Opus timestamp exceeds WebM block range');
						view.setInt16(headerEnd + 1, relativeMs);
						const toc = chunk[headerEnd + 4];
						const config = toc >> 3;
						const frameMs = config >= 16 ? 2.5 * (2 ** (config & 3)) :
							config >= 12 ? 10 * (2 ** (config & 1)) : [10, 20, 40, 60][config & 3];
						const code = toc & 3;
						const frames = code === 3 ? chunk[headerEnd + 5] & 63 : code === 0 ? 1 : 2;
						if (!frames || frames * frameMs > 120) throw new Error('Invalid Opus packet duration');
						if (opusTimeMs >= nextClockReport) {
							console.log(`[Opus clock] webm=${originalMs}ms | audio=${opusTimeMs}ms | difference=${(originalMs - opusTimeMs).toFixed(1)}ms`);
							nextClockReport = opusTimeMs + 5000;
						}
						opusTimeMs += frames * frameMs;
					}
					clusterParts.push(chunk.subarray(offset, end));
					offset = end;
				}
				remainder = chunk.slice(offset);
				if (splitCluster || clusterStarted === undefined) flushCluster();
			}
			if (captureSample) {
				console.log('[Channel test] Recording the live WebM for 40 seconds');
				recorder.onstop = () => {
					if (failed) return;
					const file = document.getElementById('channel-sample-file');
					file.href = URL.createObjectURL(new Blob(sampleChunks, { type: recorder.mimeType }));
					file.hidden = false;
					sampleChunks.length = 0;
					sampleButton.disabled = false;
					console.log('[Channel test] Sample ready. Reload to resume live MediaSource playback.');
				};
			}
			recorder.ondataavailable = ({ data }) => {
				if (failed || !data.size) return;
				if (captureSample) sampleChunks.push(data);
				if (pending.length >= 80) return restoreDirectAudio('Audio buffer backlog');
				input = input.then(async () => {
					if (!failed) groupWebM(await data.arrayBuffer());
				}).catch(restoreDirectAudio);
			};
			recorder.onerror = event => restoreDirectAudio(event.error);
			recorder.start(100);
			if (captureSample) setTimeout(() => {
				if (recorder.state === 'recording') recorder.stop();
			}, 40000);
			console.log(`[Channel audio] MediaSource playback started | mode=${buffer.mode}`);
		} catch (error) {
			restoreDirectAudio(error);
		}
	}, { once: true });
	channelPlayer.loop = false;
	channelPlayer.preload = 'auto';
	channelPlayer.src = url;
} else {
	channelPlayer.srcObject = channelOutput.stream;
	console.log('[Channel audio] Direct stream playback selected');
	if (modeSelect.value === 'background') {
		const backgroundPlayer = new Audio();
		backgroundPlayer.preload = 'auto';
		backgroundPlayer.loop = true;
		backgroundPlayer.src = 'channel-silence.webm';
		function syncBackgroundPlayer() {
			if (document.hidden && !channelPlayer.paused) {
				backgroundPlayer.play().catch(error => {
					if (document.hidden && error.name !== 'AbortError') console.warn(`[Background player] ${error.message}`);
				});
			} else {
				backgroundPlayer.pause();
			}
		}
		document.addEventListener('visibilitychange', syncBackgroundPlayer);
		channelPlayer.addEventListener('play', syncBackgroundPlayer);
		channelPlayer.addEventListener('pause', syncBackgroundPlayer);
		window.addEventListener('pagehide', () => backgroundPlayer.pause());
		window.addEventListener('pageshow', syncBackgroundPlayer);
	}
}
channelPlayer.addEventListener('pause', () => {
	channelPaused = true;
});
channelPlayer.addEventListener('play', () => {
	channelPaused = false;
	if (!channelPlayer.srcObject && channelPlayer.buffered.length) {
		const end = channelPlayer.buffered.end(channelPlayer.buffered.length - 1);
		if (end - channelPlayer.currentTime > 1) channelPlayer.currentTime = end - 0.4;
	}
	if (voiceOutput.state === 'suspended') voiceOutput.resume().catch(error => trigger_warning(error.message));
});

function startChannelAudio() {
	channelPaused = false;
	return Promise.all([voiceOutput.resume(), channelPlayer.play()]);
}

function unlockChannelAudio() {
	if (!channelPaused && (channelPlayer.paused || voiceOutput.state !== 'running')) {
		startChannelAudio().catch(() => {});
	}
}
document.addEventListener('click', event => {
	if (event.target !== channelPlayer) unlockChannelAudio();
});
unlockChannelAudio();

if ('mediaSession' in navigator) {
	const session = navigator.mediaSession;
	const title = document.getElementById('conversation-title');
	function updateMediaTitle() {
		session.metadata = new MediaMetadata({ title: title.textContent.trim() || 'Astra Talk', artist: 'Astra Talk' });
	}
	new MutationObserver(updateMediaTitle).observe(title, { childList: true, characterData: true, subtree: true });
	updateMediaTitle();
	session.setActionHandler('play', () => startChannelAudio().catch(error => trigger_warning(error.message)));
	session.setActionHandler('pause', () => channelPlayer.pause());
	channelPlayer.addEventListener('playing', () => { session.playbackState = 'playing'; });
	channelPlayer.addEventListener('pause', () => { session.playbackState = 'paused'; });
}

// ΤΕΣΤ: Κάθε ζωντανή μετάδοση συνδέεται στον μόνιμο player του καναλιού.
function playVoice(stream) {
	const player = new Audio();
	if (modeSelect.value !== 'media') {
		player.srcObject = stream;
		function syncControls() {
			player.muted = channelPlayer.paused || channelPlayer.muted;
			player.volume = channelPlayer.volume;
		}
		syncControls();
		for (const event of ['play', 'pause', 'volumechange']) channelPlayer.addEventListener(event, syncControls);
		player.play().catch(error => { if (player.srcObject) trigger_warning(error.message); });
		return () => {
			for (const event of ['play', 'pause', 'volumechange']) channelPlayer.removeEventListener(event, syncControls);
			player.pause();
			player.srcObject = null;
		};
	}
	const source = voiceOutput.createMediaStreamSource(stream);
	source.connect(channelOutput);
	player.muted = true;
	player.srcObject = stream;
	player.play().catch(error => { if (player.srcObject) trigger_warning(error.message); });
	return () => {
		player.pause();
		source.disconnect();
		player.srcObject = null;
	};
}
