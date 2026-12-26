if (typeof AudioWorkletProcessor !== 'undefined') {
	class MicrophonePCM extends AudioWorkletProcessor {
		constructor() {
			super();
			this.port.onmessage = () => {
				this.port.postMessage(null);
				this.stopped = true;
			};
		}
		process(inputs) {
			if (this.stopped) return false;
			const samples = inputs[0][0];
			if (samples?.length) {
				const buffer = new ArrayBuffer(samples.length * 2);
				const view = new DataView(buffer);
				for (let i = 0; i < samples.length; i++) {
					const value = Math.max(-1, Math.min(1, samples[i]));
					view.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
				}
				this.port.postMessage(buffer, [buffer]);
			}
			return true;
		}
	}
	registerProcessor('microphone-pcm', MicrophonePCM);
} else {
const microphoneModule = document.currentScript.src;
document.addEventListener('DOMContentLoaded', () => {
	const bar = document.getElementById('speech-user-input');
	const mic = document.getElementById('speech-input-microphone');
	const label = bar.querySelector('.speech-input-label');
	const wave = document.getElementById('speech-wave').getContext('2d');
	let active = null;
	let microphoneGranted = false;
	let microphonePermission;
	navigator.permissions?.query({ name: 'microphone' }).then(status => {
		microphonePermission = status;
		status.addEventListener('change', () => {
			microphoneGranted = status.state === 'granted';
		});
	}).catch(() => {}); // Permission status is optional on some browsers.

	function makeRecording(chunks, rate) {
		const frameBytes = 2;
		const dataBytes = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
		const bytes = new Uint8Array(44);
		const header = new DataView(bytes.buffer);
		const encoder = new TextEncoder();
		bytes.set(encoder.encode('RIFF'), 0);
		header.setUint32(4, 36 + dataBytes, true);
		bytes.set(encoder.encode('WAVEfmt '), 8);
		header.setUint32(16, 16, true);
		header.setUint16(20, 1, true);
		header.setUint16(22, 1, true);
		header.setUint32(24, rate, true);
		header.setUint32(28, rate * frameBytes, true);
		header.setUint16(32, frameBytes, true);
		header.setUint16(34, 16, true);
		bytes.set(encoder.encode('data'), 36);
		header.setUint32(40, dataBytes, true);
		return new Blob([bytes, ...chunks], { type: 'audio/wav' });
	}

	function releaseAudio(session) {
		document.dispatchEvent(new CustomEvent('channel-voice-stop', { detail: session.stream }));
		session.processor?.disconnect();
		cancelAnimationFrame(session.frame);
		session.stream?.getTracks().forEach(track => track.stop());
		session.audio = null;
	}

	function releaseBar(session) {
		clearTimeout(session.startTimer);
		releaseAudio(session);
		delete bar.dataset.recording;
		wave.clearRect(0, 0, wave.canvas.width, wave.canvas.height);
		bar.style.removeProperty('--voice-level');
		label.textContent = 'Push to talk';
		mic.setAttribute('aria-pressed', 'false');
	}

	async function finish(session, submit) {
		if (active !== session) return;
		active = null;
		const audio = session.audio;
		const processor = session.processor;
		let drainTimer;
		try {
			let drained;
			if (submit && processor) {
				drained = new Promise((resolve, reject) => {
					session.drained = resolve;
					drainTimer = setTimeout(() => reject(new Error('PCM recording did not finish.')), 5000);
				});
				processor.port.postMessage('stop');
			}
			releaseBar(session);
			if (!drained) return;
			await drained;
			if (!session.chunks.length) throw new Error('No PCM audio frames received.');
			const clip = makeRecording(session.chunks, audio.sampleRate);
			const message = session.message;
			message.position = await getSharedPosition(session.channelId);
			const audioKey = `.skia/transcription/${channelFileId(session.channelId)}/${message.id}.wav`;
			message.audioSha256 = await fileDigest(clip);
			message.audioExtension = 'wav';
			message.audioSize = clip.size;
			message.transcriptionHistory = [createTranscriptionEntry(message, 'queued', 'Transcribing…')];
			await setStorageData(audioKey, clip);
			try {
				await deliverGroupMessage({ type: 'new-group-message', today: session.channelId, message }, 'local');
			} catch (error) {
				if (message.audioExtension) await removeStorageData(audioKey);
				throw error;
			}
		} catch (error) {
			trigger_error(error);
		} finally {
			clearTimeout(drainTimer);
			processor?.port.close();
			if (audio && audio.state !== 'closed') await audio.close().catch(error => trigger_warning(error.message));
		}
	}

	function release(submit = true) {
		const session = active;
		if (!session || session.released) return;
		session.released = true;
		document.dispatchEvent(new CustomEvent('channel-voice-stop', { detail: session.stream }));
		if (session.permissionOnly) {
			mic.setAttribute('aria-pressed', 'false');
			return;
		}
		finish(session, submit && bar.dataset.recording === 'listening');
	}

	async function press(input) {
		if (active) return;
		const session = { input, released: false, awaitingMicrophone: true };
		active = session;
		bar.dataset.recording = 'waiting';
		label.textContent = 'Please wait…';
		mic.setAttribute('aria-pressed', 'true');
		try {
			session.permissionOnly = !microphoneGranted && microphonePermission?.state !== 'granted';
			if (session.permissionOnly) label.textContent = 'Waiting for microphone permission…';
			let track;
			{
				const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
				if (active !== session) {
					stream.getTracks().forEach(item => item.stop());
					return;
				}
				session.stream = stream;
				if (session.permissionOnly) {
					microphoneGranted = true;
					finish(session, false);
					trigger_correct('Microphone access granted. Press and hold the mic button to speak in the channel.');
					return;
				}
				[track] = stream.getAudioTracks();
				if (!track) throw new Error('No microphone audio track is available.');
			}
			const [channelId, peerId] = await Promise.all([ensureActiveChatSession(), localPeerId]);
			if (active !== session) return;
			session.channelId = channelId;
			if (channelId) await ensureChannelLicense(channelId);
			if (!channelId || activeChatSessionId !== channelId) {
				if (active === session) await finish(session, false);
				return;
			}
			if (active !== session || session.released) return;
			session.message = {
				id: crypto.randomUUID(), role: 'user', peerId,
				...await readPersonalProfile(channelId),
				content: ''
			};
			if (active !== session || session.released || track.readyState !== 'live') return;
			const audio = session.audio = new AudioContext();
			await audio.audioWorklet.addModule(microphoneModule);
			if (active !== session) return;
			await audio.resume();
			if (active !== session) return;
			const source = audio.createMediaStreamSource(session.stream);
			const processor = session.processor = new AudioWorkletNode(audio, 'microphone-pcm', {
				channelCount: 1, channelCountMode: 'explicit'
			});
			session.chunks = [];
			processor.port.onmessage = ({ data }) => {
				if (data === null) session.drained?.();
				else session.chunks.push(data);
			};
			processor.onprocessorerror = event => {
				if (active === session) finish(session, false);
				trigger_error(event.message || event.type);
			};
			source.connect(processor);
			processor.connect(audio.destination);
			const analyser = audio.createAnalyser();
			analyser.fftSize = 512;
			source.connect(analyser);
			const samples = new Uint8Array(analyser.fftSize);
			function updateLevel() {
				if (active !== session || session.released) return;
				analyser.getByteTimeDomainData(samples);
				const { width, height } = wave.canvas;
				wave.clearRect(0, 0, width, height);
				wave.beginPath();
				wave.moveTo(0, height);
				const samplesPerPoint = 16;
				const pointCount = Math.ceil(samples.length / samplesPerPoint);
				for (let point = 0; point < pointCount; point++) {
					const start = point * samplesPerPoint;
					const end = Math.min(start + samplesPerPoint, samples.length);
					let peak = 0;
					for (let i = start; i < end; i++) {
						peak = Math.max(peak, Math.abs(samples[i] - 128) / 128);
					}
					const rise = Math.min(1, peak * 2.5);
					wave.lineTo(point * width / (pointCount - 1), (height - 3) * (1 - rise));
				}
				wave.lineTo(width, height);
				wave.closePath();
				wave.fillStyle = 'rgba(40, 173, 105, 0.55)';
				wave.fill();
				session.frame = requestAnimationFrame(updateLevel);
			}
			microphoneGranted = true;
			session.awaitingMicrophone = false;
			bar.dataset.recording = 'listening';
			document.dispatchEvent(new CustomEvent('channel-voice-start', { detail: { today: channelId, stream: session.stream } }));
			label.textContent = 'Listening';
			if (analyser) updateLevel();
		} catch (error) {
			if (active !== session) return;
			if (error.name === 'NotAllowedError') microphoneGranted = false;
			finish(session, false);
			trigger_error(error);
		}
	}

	bar.addEventListener('pointerdown', event => {
		if (active || event.button !== 0 || event.target.closest('.speech-input-actions')) return;
		event.preventDefault();
		bar.setPointerCapture(event.pointerId);
		press(event.pointerId);
	});
	bar.addEventListener('pointerup', event => {
		if (active?.input === event.pointerId) release();
	});
	bar.addEventListener('pointermove', event => {
		if (active?.input !== event.pointerId || active.released) return;
		const bounds = bar.getBoundingClientRect();
		if (event.clientX < bounds.left || event.clientX > bounds.right ||
			event.clientY < bounds.top || event.clientY > bounds.bottom) release();
	});
	for (const type of ['pointercancel', 'lostpointercapture']) {
		bar.addEventListener(type, event => {
			if (active?.input === event.pointerId) release(false);
		});
	}
	mic.addEventListener('keydown', event => {
		if (event.key !== ' ' && event.key !== 'Enter') return;
		event.preventDefault();
		if (!event.repeat) press(event.key);
	});
	mic.addEventListener('keyup', event => {
		if (active?.input === event.key) { event.preventDefault(); release(); }
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape' && active?.awaitingMicrophone) {
			finish(active, false);
		}
		else if (event.key === 'Escape') release(false);
	});
	window.addEventListener('blur', () => release(false));
	document.addEventListener('active-group-changed', event => {
		if (active?.channelId && active.channelId !== event.detail) {
			release(false);
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) return;
		if (active?.awaitingMicrophone) {
			finish(active, false);
		}
		else release(false);
	});
});
}
