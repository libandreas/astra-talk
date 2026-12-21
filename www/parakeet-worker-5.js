// Olicorne's ONNX export of moondream/parakeet-ultra (CC BY 4.0).
// Browser dependencies: parakeet.js (Yunus Seyhan Dede), hash-wasm (Dani Biro)
// and ONNX Runtime (Microsoft). Each is fetched from its upstream MIT distribution.
const revision = 'a5d45d5a3e5808d88530630d9a8f0582fa1654b9';
const model = 'https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx/resolve/' + revision + '/';
const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.1/dist/';
const encoderName = 'int8/encoder-model.int8.onnx';
const decoderName = 'fp32/decoder_joint-model.onnx';
const manifest = [
	['sha256.umd.min.js', 'https://cdn.jsdelivr.net/npm/hash-wasm@4.12.0/dist/', 18616, 'ed7f5896b41aba98909ab143264c5b2ae5c81abf2e47f08dd2d1c0d02ce623de'],
	['mel.js', 'https://raw.githubusercontent.com/ysdede/parakeet.js/13018bce783cc48e7ec717de6dd437b883040896/src/', 32093, '103ffc4e318f470bdd3e6d831507272b7b12ab75390b3c1c6fc92a8bf0f56122'],
	['ort.wasm.min.mjs', runtime, 49972, 'c3d0b1a2618cbf1ec9033071de54d6d99d214a384c001de4d065fa4310f87386'],
	['ort-wasm-simd-threaded.mjs', runtime, 24274, '3101568d9c131ea89d4c693fbff3e0d0c3dcbcf1baa09fd871b86662a071bd1a'],
	['ort-wasm-simd-threaded.wasm', runtime, 12297086, 'fd078a39438a65660fc6c9df8d42fc886b5bf2931d6dbdd8dc51a17b1221499f'],
	['config.json', model, 97, '666903c76b9798caf2c210afd4f6cd60b08a8dbf9800ec8d7a3bc0d2148ac466'],
	['vocab.txt', model, 93939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
	[decoderName, model, 9296, '7fa05c5183dfc89dbb0f34d4b2e7935f877762f2438bbcc79729f4e2d00eb041'],
	[decoderName + '.data', model, 72514072, '5d6873a9bf49b704270a3e3dcc6c71090e1edd3248c6499b5d3cadd9f23dbcec'],
	[encoderName, model, 649431593, '714047d70be4b612dce02e0ab2f9e0d6552f78adc421f408d154070796bc2dcf']
].map(([name, base, size, hash]) => ({ name, url: base + name, size, hash }));

function describe(error) {
	const code = error?.code ? ' ' + error.code : '';
	return (error?.name ? error.name + code + ': ' : '') + (error?.message ?? String(error));
}

async function importScript(file) {
	const url = URL.createObjectURL(new Blob([file], { type: 'text/javascript' }));
	try {
		return await import(url);
	} finally {
		URL.revokeObjectURL(url);
	}
}

async function checksum(handle, size) {
	if (size <= 16 * 1024 * 1024) {
		const bytes = new Uint8Array(size);
		if (handle.read(bytes, { at: 0 }) !== size) throw new Error('Incomplete cache read.');
		const digest = await crypto.subtle.digest('SHA-256', bytes);
		return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
	}
	// Bound memory use when verifying the encoder.
	const hash = await self.hashwasm.createSHA256();
	const block = new Uint8Array(4 * 1024 * 1024);
	for (let at = 0; at < size;) {
		const count = handle.read(block, { at });
		if (!count) throw new Error('Incomplete cache read at byte ' + at);
		hash.update(block.subarray(0, count));
		at += count;
	}
	return hash.digest('hex');
}

async function download(handle, { name, url, size }, offset) {
	const controller = new AbortController();
	let timeout;
	function resetTimeout() {
		clearTimeout(timeout);
		timeout = setTimeout(() => controller.abort(new DOMException('No data received for 60 seconds.', 'TimeoutError')), 60000);
	}
	let reader;
	try {
		resetTimeout();
		const response = await fetch(url, {
			credentials: 'omit', cache: 'no-store', signal: controller.signal,
			headers: offset ? { Range: 'bytes=' + offset + '-' } : {}
		});
		if (!response.ok) {
			throw new Error('HTTP ' + response.status + ' ' + response.statusText + '\n' + await response.text());
		}
		if (response.status === 206) {
			const range = response.headers.get('Content-Range');
			if (range && !range.startsWith('bytes ' + offset + '-')) throw new Error('HTTP 206 Content-Range: ' + range);
		} else if (offset) {
			handle.truncate(0);
			offset = 0;
		}
		reader = response.body.getReader();
		const start = performance.now();
		let last = start, loaded = offset;
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			resetTimeout();
			if (loaded + value.length > size) throw new Error('Download exceeds ' + size + ' bytes.');
			for (let i = 0; i < value.length;) {
				const written = handle.write(value.subarray(i), { at: loaded });
				if (!written) throw new Error('Cache write stopped at byte ' + loaded);
				loaded += written;
				i += written;
			}
			const now = performance.now();
			if (now - last >= 200) {
				postMessage({ type: 'file', name, loaded, state: 'Downloading', speed: (loaded - offset) * 1000 / (now - start) });
				last = now;
			}
		}
		handle.flush();
		if (loaded !== size) throw new Error('Received ' + loaded + ' of ' + size + ' bytes.');
	} catch (error) {
		throw controller.signal.reason || error;
	} finally {
		clearTimeout(timeout);
		controller.abort();
		reader?.releaseLock();
	}
}

async function cacheFiles(root) {
	let directory = root;
	for (const folder of ['.skia', 'models', 'parakeet-ultra', revision]) {
		directory = await directory.getDirectoryHandle(folder, { create: true });
	}
	const files = new Map();
	const failures = [];
	for (const item of manifest) {
		const { name, size, hash } = item;
		let loaded = 0;
		try {
			const file = await directory.getFileHandle(name.split('/').pop(), { create: true });
			const handle = await file.createSyncAccessHandle();
			try {
				loaded = handle.getSize();
				if (loaded > size) {
					handle.truncate(0);
					loaded = 0;
				}
				const cached = loaded === size;
				if (!cached) {
					postMessage({ type: 'file', name, loaded, state: loaded ? 'Resuming' : 'Downloading' });
					await download(handle, item, loaded);
					loaded = size;
				}
				postMessage({ type: 'file', name, loaded, state: 'Verifying' });
				if (size > 16 * 1024 * 1024 && !self.hashwasm) {
					throw new Error('Verification skipped because sha256.umd.min.js failed to load.');
				}
				const actual = await checksum(handle, size);
				if (actual !== hash) {
					handle.truncate(0);
					loaded = 0;
					throw new Error('SHA-256 mismatch. Expected ' + hash + ', received ' + actual);
				}
				postMessage({ type: 'file', name, loaded, state: cached ? 'Cached' : 'Saved' });
			} catch (error) {
				loaded = handle.getSize();
				throw error;
			} finally {
				handle.close();
			}
			const verified = await file.getFile();
			if (name === 'sha256.umd.min.js') await importScript(verified);
			files.set(name, verified);
		} catch (error) {
			const state = describe(error);
			failures.push(name + ': ' + state);
			postMessage({ type: 'file', name, loaded, state });
		}
	}
	if (failures.length) throw new Error(failures.join('\n'));
	return files;
}

let ort, processor, encoder, decoder, vocabulary, frameSamples;
const sampleRate = 16000;

async function initialize(root) {
	postMessage({ type: 'files', files: manifest.map(({ name, size }) => ({ name, size })) });
	const files = await navigator.locks.request('parakeet-ultra-cache', () => {
		postMessage({ type: 'status', state: 'Preparing Parakeet Ultra…' });
		return cacheFiles(root);
	});
	postMessage({ type: 'status', state: 'Loading Parakeet Ultra…' });
	const config = JSON.parse(await files.get('config.json').text());
	frameSamples = 160 * config.subsampling_factor;
	const { JsPreprocessor } = await importScript(files.get('mel.js'));
	processor = new JsPreprocessor({ nMels: config.features_size });
	vocabulary = [];
	for (const line of (await files.get('vocab.txt').text()).trimEnd().split(/\r?\n/)) {
		const space = line.lastIndexOf(' ');
		const token = line.slice(0, space);
		vocabulary[Number(line.slice(space + 1))] = /^<.*>$/.test(token) ? '' : token.replaceAll('▁', ' ');
	}
	ort = await importScript(files.get('ort.wasm.min.mjs'));
	ort.env.wasm.numThreads = self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
		? Math.min(4, Math.max(1, Math.ceil((navigator.hardwareConcurrency || 8) / 2))) : 1;
	ort.env.wasm.proxy = false;
	const mjs = URL.createObjectURL(new Blob([files.get('ort-wasm-simd-threaded.mjs')], { type: 'text/javascript' }));
	const wasm = URL.createObjectURL(new Blob([files.get('ort-wasm-simd-threaded.wasm')], { type: 'application/wasm' }));
	try {
		ort.env.wasm.wasmPaths = { mjs, wasm };
		const bytes = async name => new Uint8Array(await files.get(name).arrayBuffer());
		const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
		encoder = await ort.InferenceSession.create(await bytes(encoderName), options);
		decoder = await ort.InferenceSession.create(await bytes(decoderName), {
			...options, externalData: [{ path: 'decoder_joint-model.onnx.data', data: await bytes(decoderName + '.data') }]
		});
	} finally {
		URL.revokeObjectURL(mjs);
		URL.revokeObjectURL(wasm);
	}
	postMessage({ type: 'ready' });
}

function argmax(values, from, end) {
	let best = from;
	for (let i = from + 1; i < end; i++) {
		if (values[i] > values[best]) best = i;
	}
	return best - from;
}

// Greedy TDT decoding. Only nonblank emissions advance the recurrent state.
async function decodeFrames(encoded, from, until) {
	const [, width, frames] = encoded.dims;
	const features = encoded.data;
	const blank = vocabulary.length - 1;
	const inputs = {
		encoder_outputs: new ort.Tensor('float32', new Float32Array(width), [1, width, 1]),
		targets: new ort.Tensor('int32', Int32Array.of(blank), [1, 1]),
		target_length: new ort.Tensor('int32', Int32Array.of(1), [1]),
		input_states_1: new ort.Tensor('float32', new Float32Array(1280), [2, 1, 640]),
		input_states_2: new ort.Tensor('float32', new Float32Array(1280), [2, 1, 640])
	};
	const frame = inputs.encoder_outputs.data;
	let text = '', emitted = 0;
	try {
		for (let t = 0; t < frames;) {
			for (let i = 0; i < width; i++) frame[i] = features[i * frames + t];
			const output = await decoder.run(inputs, ['outputs', 'output_states_1', 'output_states_2']);
			try {
				const logits = output.outputs.data;
				const token = argmax(logits, 0, vocabulary.length);
				const step = argmax(logits, vocabulary.length, logits.length);
				if (token !== blank) {
					const position = t * frameSamples;
					if (position >= from && position < until) text += vocabulary[token];
					inputs.targets.data[0] = token;
					inputs.input_states_1.data.set(output.output_states_1.data);
					inputs.input_states_2.data.set(output.output_states_2.data);
					emitted++;
				}
				if (step || token === blank || emitted >= 10) {
					t += step || 1;
					emitted = 0;
				}
			} finally {
				for (const tensor of Object.values(output)) tensor.dispose();
			}
		}
		return text;
	} finally {
		for (const tensor of Object.values(inputs)) tensor.dispose();
	}
}

async function transcribeWindow(samples, from, until) {
	const { features, length } = processor.process(samples);
	if (!length) return '';
	const inputs = {
		audio_signal: new ort.Tensor('float32', features, [1, processor.nMels, features.length / processor.nMels]),
		length: new ort.Tensor('int64', BigInt64Array.of(BigInt(length)), [1])
	};
	let encoded;
	try {
		encoded = await encoder.run(inputs, [encoder.outputNames[0]]);
		return await decodeFrames(encoded[encoder.outputNames[0]], from, until);
	} finally {
		for (const tensor of Object.values(inputs)) tensor.dispose();
		if (encoded) for (const tensor of Object.values(encoded)) tensor.dispose();
	}
}

// Use the quietest 20 ms within one second of the planned cut.
function quietCut(samples, center) {
	let best = center, minimum = Infinity;
	const span = sampleRate / 50;
	for (let start = center - sampleRate; start + span <= center + sampleRate; start += span) {
		let energy = 0;
		for (let i = start; i < start + span; i++) energy += samples[i] * samples[i];
		if (energy < minimum) {
			minimum = energy;
			best = start + span / 2;
		}
	}
	return best;
}

async function transcribe(pcm, language) {
	// Ultra infers the spoken language. The preferred locale is diagnostic only.
	let start = 0, from = 0, text = '';
	while (start < pcm.length) {
		postMessage({ type: 'processing' });
		const end = Math.min(start + 60 * sampleRate, pcm.length);
		const last = end === pcm.length;
		const cut = last ? end : quietCut(pcm, end - sampleRate);
		text += await transcribeWindow(pcm.subarray(start, end), from - start, cut - start);
		if (last) break;
		from = cut;
		start = end - 2 * sampleRate;
	}
	text = text.replace(/\s+/g, ' ').trim();
	if (!text) throw new Error('Parakeet Ultra returned no text. Preferred language: ' + language);
	return text;
}

self.onmessage = async ({ data }) => {
	try {
		if (data.type === 'initialize') await initialize(data.root);
		if (data.type === 'transcribe') postMessage({ type: 'result', text: await transcribe(data.pcm, data.language) });
	} catch (error) {
		postMessage({ type: data.type === 'initialize' ? 'failure' : 'error', message: describe(error) });
	}
};
