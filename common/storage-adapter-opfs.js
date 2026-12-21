let storageRoute;
let storageReady;
let opfsRoot;

function parseMsgManagerTextRecord(rawValue) {
	const record = {};
	for (const line of String(rawValue ?? '').split(/\r?\n/)) {
		const separator = line.indexOf('=');
		if (separator < 1) continue;
		const key = line.slice(0, separator).trim();
		if (key) record[key] = line.slice(separator + 1).trim();
	}
	return record;
}

function getStorageRoute() {
	return storageRoute;
}

async function initStorage() {
	if (!storageReady) {
		storageReady = openStorage().catch(error => {
			storageReady = null;
			throw error;
		});
	}
	return storageReady;
}

async function openStorage() {
	if (navigator.storage?.getDirectory) {
		try {
			const root = await navigator.storage.getDirectory();
			opfsRoot = await root.getDirectoryHandle('astra-talk', { create: true });
			const probe = await opfsRoot.getFileHandle('.write-test-' + crypto.randomUUID(), { create: true });
			try {
				const writer = await probe.createWritable();
				await writer.close();
			} finally {
				await opfsRoot.removeEntry(probe.name);
			}
			storageRoute = 'opfs';
			const skia = await opfsRoot.getDirectoryHandle('.skia', { create: true });
			for await (const entry of skia.values()) {
				if (entry.kind === 'file' && /^chat-\d{14}\.html?$/.test(entry.name)) {
					try { await skia.removeEntry(entry.name); }
					catch (error) { if (error.name !== 'NotFoundError') throw error; }
				}
			}
			return opfsRoot;
		} catch (error) {
			opfsRoot = null;
			if (!['SecurityError', 'NotAllowedError', 'NotSupportedError', 'InvalidStateError',
				'UnknownError', 'NoModificationAllowedError'].includes(error.name)) throw error;
		}
	}

	const storage = window.localStorage;
	const probe = '.write-test-' + Math.random();
	storage.setItem(probe, '1');
	storage.removeItem(probe);

	storageRoute = 'local';
	for (const key of Object.keys(storage)) {
		if (/^\.skia\/chat-\d{14}\.html?$/.test(key)) storage.removeItem(key);
	}
}
function opfsPath(key) {
	if (typeof key !== 'string' || !key.trim()) throw new Error('Invalid storage path');
	const parts = key.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').split('/');
	if (parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f]/.test(part))) throw new Error('Invalid storage path: ' + key);
	return parts;
}
function checkStorageTarget(options) {
	if (options.expectedStorageTarget && options.expectedStorageTarget.route !== storageRoute) throw new Error('Storage destination changed. Reopen the preview.');
	options.signal?.throwIfAborted();
}
async function opfsParent(key, create = false) {
	const parts = opfsPath(key);
	const name = parts.pop();
	let directory = opfsRoot;
	for (const part of parts) directory = await directory.getDirectoryHandle(part, { create });
	return { directory, name };
}
async function hasStoredFile(key) {
	await initStorage();
	if (storageRoute !== 'opfs') return false;
	try {
		const { directory, name } = await opfsParent(key);
		const handle = await directory.getFileHandle(name);
		return (await handle.getFile()).size > 0;
	} catch (error) {
		if (error.name === 'NotFoundError') return false;
		throw error;
	}
}

async function listStoredFileNames(directoryPath) {
	await initStorage();
	const parts = opfsPath(directoryPath);
	if (storageRoute === 'local') {
		const prefix = parts.join('/') + '/';
		return Object.keys(window.localStorage).filter(key => key.startsWith(prefix))
			.map(key => key.slice(prefix.length)).filter(name => name && !name.includes('/'));
	}
	let directory = opfsRoot;
	try {
		for (const part of parts) directory = await directory.getDirectoryHandle(part);
	} catch (error) {
		if (error.name === 'NotFoundError') return [];
		throw error;
	}
	const names = [];
	for await (const entry of directory.values()) {
		if (entry.kind === 'file') names.push(entry.name);
	}
	return names;
}
function shouldSerializeAsJson(key) { return typeof key === 'string' && key.toLowerCase().endsWith('.json'); }
function shouldUseFileStorage(key) {
	return typeof key === 'string' && !/^\.(?:skia|prompts)\//i.test(key.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, ''));
}



function isSkiaWorkspaceFile(key) {
	return typeof key === 'string' && key.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase().startsWith('.skia/');
}

function storageValuesAreEqual(firstValue, secondValue) {
	if (firstValue === secondValue) {
		return true;
	}

	if (
		firstValue === null ||
		secondValue === null ||
		typeof firstValue !== 'object' ||
		typeof secondValue !== 'object'
	) {
		return false;
	}

	return JSON.stringify(firstValue) === JSON.stringify(secondValue);
}

function isImageStorageKey(key) {
	const lowerKey = String(key || '').toLowerCase();
	return lowerKey.endsWith('.jpg') || lowerKey.endsWith('.jpeg') ||
		lowerKey.endsWith('.webp') || lowerKey.endsWith('.png') ||
		lowerKey.endsWith('.gif') || lowerKey.endsWith('.bmp') ||
		lowerKey.endsWith('.svg');
}


async function getStorageData(key, options = {}) { return readStorageData(key, options); }
async function readStorageData(key, options = {}) {
	await initStorage();
	checkStorageTarget(options);
	if (storageRoute === 'local') {
		return decodeStoredValue(key, window.localStorage.getItem(key), options);
	}
	return navigator.locks.request('astra-talk:file:' + opfsPath(key).join('/'), { mode: 'shared', signal: options.signal }, async () => {
		try {
			const { directory, name } = await opfsParent(key);
			const file = await (await directory.getFileHandle(name)).getFile();
			if (key.startsWith('.skia/transcription/')) {
				return new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified });
			}
			// A first write interrupted before close can leave an empty file handle.
			if (!file.size) return null;
			// Read the record while writers in other windows are waiting.
			if (await file.slice(0, 1).text() === '\0') {
				const blob = file.slice(1, file.size, file.type);
				return options.as === 'text' ? await blob.text() : new Blob([await blob.arrayBuffer()], { type: blob.type });
			}
			const value = JSON.parse(await file.text()).value;
			return decodeStoredValue(key, value, options);
		} catch (error) {
			if (error.name === 'NotFoundError') return null;
			throw error;
		}
	});
}

function decodeStoredValue(key, value, options) {
	let parsed = value;
	if (typeof value === 'string' && (shouldSerializeAsJson(key) || value.trimStart().startsWith('{'))) {
		try {
			parsed = JSON.parse(value);
		} catch {
			return value;
		}
	}
	// Base64 is read only for attachments saved by the previous adapter.
	if ((parsed?.__storageType === 'file' || parsed?.__storageType === 'blob') &&
		typeof parsed.base64 === 'string' && typeof parsed.mimeType === 'string') {
		const bytes = Uint8Array.from(atob(parsed.base64), character => character.charCodeAt(0));
		const blob = parsed.__storageType === 'file'
			? new File([bytes], parsed.name, { type: parsed.mimeType, lastModified: parsed.lastModified })
			: new Blob([bytes], { type: parsed.mimeType });
		return options.as === 'text' ? blob.text() : blob;
	}
	if (options.as === 'text' || options.as === 'blob') {
		return value === null || typeof value === 'string' ? value : JSON.stringify(value);
	}
	return shouldSerializeAsJson(key) ? parsed : value;
}
async function setStorageData(key, value, options = {}) {
	await initStorage();
	checkStorageTarget(options);
	const binary = value instanceof Blob;
	if (binary && storageRoute === 'local') {
		throw new Error('Saving attachments requires OPFS. Local storage supports text and JSON only.');
	}
	let storedValue = value;
	if (!binary && typeof value !== 'string') {
		storedValue = shouldSerializeAsJson(key) || (typeof value === 'object' && value !== null)
			? JSON.stringify(value) : String(value);
	}
	if (storageRoute === 'local') {
		window.localStorage.setItem(key, storedValue);
		return;
	}
	await navigator.locks.request('astra-talk:file:' + opfsPath(key).join('/'), { signal: options.signal }, async () => {
		const { directory, name } = await opfsParent(key, true);
		const writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
		try {
			if (binary) {
				if (!key.startsWith('.skia/transcription/')) await writable.write(new Uint8Array([0]));
				await writable.write(value);
			} else {
				await writable.write(JSON.stringify({ value: storedValue }));
			}
			await writable.close();
		} catch (error) {
			await writable.abort().catch(() => {});
			throw error;
		}
	});
}
async function removeStorageData(key, options = {}) {
	await initStorage();
	checkStorageTarget(options);
	if (storageRoute === 'local') {
		window.localStorage.removeItem(key);
		return;
	}
	await navigator.locks.request('astra-talk:file:' + opfsPath(key).join('/'), { signal: options.signal }, async () => {
		try {
			const { directory, name } = await opfsParent(key);
			await directory.removeEntry(name, { recursive: options.recursive === true });
		} catch (error) {
			if (error.name !== 'NotFoundError') throw error;
		}
	});
}
async function listInternalStorageKeys() {
	await initStorage();
	// Απαρίθμηση μόνο των filenames για κανάλια και peers.
	const channelFile = /^\.skia\/(?:(?:chat|connected-peers)-\d{14}|departure-[\da-f-]{36})\.json$/i;
	if (storageRoute === 'local') {
		return Object.keys(window.localStorage)
			.filter(key => channelFile.test(key))
			.sort();
	}
	const keys = [];
	try {
		const directory = await opfsRoot.getDirectoryHandle('.skia');
		for await (const entry of directory.values()) {
			const key = '.skia/' + entry.name;
			if (entry.kind === 'file' && channelFile.test(key)) keys.push(key);
		}
	} catch (error) {
		if (error.name !== 'NotFoundError') throw error;
	}
	return keys.sort();
}
function getStorageInfo() { return { opfs: storageRoute === 'opfs', local: storageRoute === 'local' }; }
async function readRealFS(key, options = {}) { return getStorageData(key, options); }
async function writeRealFS(key, value) { await setStorageData(key, value); return true; }
async function readRealImageFromFS(key) { return getStorageData(key); }
async function writeRealImageToFS(key, value) { await setStorageData(key, value); return true; }
async function removeFromFS(key) { await removeStorageData(key); return true; }
