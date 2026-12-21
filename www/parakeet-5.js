'use strict';

const parakeet = (() => {
	const engine = 'parakeet-tdt-0.6b-v3';
	const workerURL = new URL('parakeet-worker-5.js', document.currentScript.src);
	workerURL.search = new URL(document.currentScript.src).search;
	const panel = document.getElementById('parakeet-panel');
	const status = document.getElementById('parakeet-status');
	const current = document.getElementById('parakeet-current');
	const progress = current.querySelector('progress');
	const label = current.querySelector('span');
	const retry = panel.querySelector('button');
	let files = [];
	let worker, timeout, pending, failure;
	let ready = false;

	function size(bytes) {
		if (bytes < 1000) return bytes + ' B';
		return bytes < 1000000 ? (bytes / 1000).toFixed(1) + ' KB' : (bytes / 1000000).toFixed(1) + ' MB';
	}

	function updateFile({ name, loaded, state, speed }) {
		const index = files.findIndex(file => file.name === name);
		progress.max = files[index].size;
		progress.value = loaded;
		progress.setAttribute('aria-label', name);
		const percent = Math.floor(progress.position * 100);
		status.textContent = 'File ' + (index + 1) + ' of ' + files.length + ' · ' + name;
		label.textContent = state + ' · ' + percent + '% · ' + size(loaded) + ' / ' + size(progress.max) +
			(speed ? ' · ' + size(speed) + '/s' : '');
		current.hidden = false;
	}

	function stop(message) {
		clearTimeout(timeout);
		worker?.terminate();
		worker = null;
		ready = false;
		failure = message;
		pending?.reject(message || new DOMException('Transcription engine changed.', 'AbortError'));
		pending = null;
		if (message) {
			status.textContent = message;
			current.hidden = true;
			retry.hidden = false;
			trigger_error(message);
			scanTranscriptions();
		}
	}

	function watchWorker() {
		clearTimeout(timeout);
		timeout = setTimeout(() => stop('TimeoutError: Parakeet Ultra did not respond for five minutes.'), 300000);
	}

	function receive({ data, currentTarget }) {
		if (currentTarget !== worker) return;
		watchWorker();
		switch (data.type) {
			case 'files':
				clearTimeout(timeout);
				status.textContent = 'Waiting for access to the model cache…';
				files = data.files;
				break;
			case 'file':
				updateFile(data);
				break;
			case 'status':
				current.hidden = true;
				status.textContent = data.state;
				break;
			case 'ready':
				clearTimeout(timeout);
				ready = true;
				status.textContent = 'Parakeet Ultra is ready.';
				scanTranscriptions();
				break;
			case 'failure':
				stop(data.message);
				break;
			case 'result':
			case 'error':
				clearTimeout(timeout);
				if (data.type === 'error') pending.reject(data.message);
				else pending.resolve(data.text);
				pending = null;
				break;
		}
	}

	async function activate(selected) {
		panel.hidden = selected !== engine;
		if (panel.hidden) {
			stop();
			return;
		}
		if (worker) return;
		failure = null;
		retry.hidden = true;
		current.hidden = true;
		status.textContent = 'Preparing Parakeet Ultra…';
		let instance;
		try {
			instance = new Worker(workerURL, { type: 'module' });
			worker = instance;
			instance.onmessage = receive;
			instance.onerror = event => {
				if (worker === instance) stop(event.message + ' (' + event.filename + ':' + event.lineno + ')');
			};
			instance.onmessageerror = event => {
				if (worker === instance) stop(formatOriginalError(event));
			};
			watchWorker();
			const root = await initStorage();
			if (worker !== instance) return;
			if (!root) throw new Error('Parakeet Ultra requires the origin private file system (OPFS).');
			instance.postMessage({ type: 'initialize', root });
		} catch (error) {
			if (!instance || worker === instance) stop(formatOriginalError(error));
		}
	}

	// The shared transcription lock covers audio decoding and worker inference.
	async function transcribe(audio, language) {
		const instance = worker;
		const context = new OfflineAudioContext(1, 1, 16000);
		let timer, decoded;
		try {
			decoded = await Promise.race([
				audio.arrayBuffer().then(buffer => context.decodeAudioData(buffer)),
				new Promise((_, reject) => {
					timer = setTimeout(() => reject(new DOMException('Audio decoding timed out.', 'TimeoutError')), 60000);
				})
			]);
		} finally {
			clearTimeout(timer);
		}
		if (!ready || instance !== worker) throw new DOMException('Transcription engine changed.', 'AbortError');
		const pcm = new Float32Array(decoded.length);
		for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
			const samples = decoded.getChannelData(channel);
			for (let i = 0; i < samples.length; i++) pcm[i] += samples[i] / decoded.numberOfChannels;
		}
		return new Promise((resolve, reject) => {
			instance.postMessage({ type: 'transcribe', pcm, language }, [pcm.buffer]);
			pending = { resolve, reject };
			watchWorker();
		});
	}

	retry.addEventListener('click', () => restartTranscriptions());
	return { engine, activate, transcribe, get ready() { return ready; }, get failure() { return failure; } };
})();
