const APP_SIGNED_LICENSE_PRODUCT = 'astra';
const APP_GUMROAD_PRODUCT_IDS = ['w8HQJOjf9HmufgHwFSsp5g=='];
const DEMO_LICENSE_KEY = 'DEMO-24-HOURS';
const DEMO_EXPIRED_MESSAGE = 'The 24-hour demo has ended.';
const APP_MARKETPLACE_PURCHASE_URL = 'https://andreaspa.gumroad.com/l/astra-talk';

const CHANNEL_CHECK_INTERVAL = 24 * 60 * 60 * 1000;

const MSG_MANAGER_LICENSE_STORAGE_KEY = '.skia/license.txt';
const MSG_MANAGER_LICENSE_PREFIX = 'P-';
const MSG_MANAGER_LICENSE_MARKER = 'Q7M9D2LX';
const MSG_MANAGER_LICENSE_PAYLOAD_LENGTH = 12;
const MSG_MANAGER_LICENSE_STATUS = {
	notFound: 'No license key entered.',
	connecting: 'Connecting...',
	connectionError: 'Connection error',
	valid: 'License via: Signature',
	gumroadValid: 'License via: Gumroad',
	invalid: 'Validation failed'
};
const MSG_MANAGER_LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnpBCz3jTPeH37GEKCAkc
0XV87oSQZLoGvDjHRrvSjuA2BbDLh5lG9GRlqRpedeWu5Q2cR+Yd1gvL6AvB3VvK
edWmoPJXcYBgM5N5Xkh7X3msIYxI76PKt20r6AFSEWWeB+/HfwR9oKx/VBmNTv1u
YIQ9gnpePXao8zx0Vz4Lqe2HXEE0ksGMbIZTzUraJq3io+yH0mwhfjm6FcK+T2m7
JdVjnqZCggx0QNTPq5G5QufCSkTcngWueSe+tN9OgjANdvFVuDq4xpqduuj3KeOi
lbRF0uSQx8HXmSojbKd1e1Dclk3QQAl5DapISALHSxBuumCTwDV1stNamxVMqW8W
1wIDAQAB
-----END PUBLIC KEY-----`;

let msgManagerLicensePublicKeyPromise = null;

function setLicenseStatus(statusText, errorMessage) {
	const statusElement = document.getElementById('license-key-status');
	if (!statusElement) {
		return;
	}

	const normalizedStatusText = String(statusText || MSG_MANAGER_LICENSE_STATUS.notFound);
	statusElement.dataset.licenseStatus = normalizedStatusText;
	const greek = document.documentElement.lang === 'el-GR';
	let displayText = normalizedStatusText;
	if (greek) {
		const status = MSG_MANAGER_LICENSE_STATUS;
		if (normalizedStatusText === status.notFound) displayText = 'Δεν έχει καταχωριστεί άδεια.';
		else if (normalizedStatusText === status.connecting) displayText = 'Σύνδεση…';
		else if (normalizedStatusText === status.connectionError) displayText = 'Σφάλμα σύνδεσης';
		else if (normalizedStatusText === status.invalid) displayText = 'Η επαλήθευση της άδειας απέτυχε';
		else if (normalizedStatusText.startsWith(status.valid)) {
			displayText = 'Έγκυρη άδεια με ψηφιακή υπογραφή' + normalizedStatusText.slice(status.valid.length);
		} else if (normalizedStatusText.startsWith(status.gumroadValid)) {
			displayText = 'Έγκυρη άδεια μέσω Gumroad' + normalizedStatusText.slice(status.gumroadValid.length);
		}
	}
	statusElement.textContent = errorMessage || displayText;
	statusElement.classList.toggle('success', normalizedStatusText.startsWith(MSG_MANAGER_LICENSE_STATUS.valid) || normalizedStatusText.startsWith(MSG_MANAGER_LICENSE_STATUS.gumroadValid));
	statusElement.classList.toggle('invalid', normalizedStatusText === MSG_MANAGER_LICENSE_STATUS.invalid || normalizedStatusText === MSG_MANAGER_LICENSE_STATUS.connectionError);

}

function normalizeLicenseKeyValue(rawValue) {
	return String(rawValue || '').trim().toUpperCase();
}

async function getLicensePublicKey() {
	if (msgManagerLicensePublicKeyPromise) {
		return msgManagerLicensePublicKeyPromise;
	}

	if (!crypto?.subtle) {
		throw new Error('Web Crypto API is unavailable.');
	}

	const pemBody = MSG_MANAGER_LICENSE_PUBLIC_KEY_PEM
		.replace(/-----BEGIN PUBLIC KEY-----/g, '')
		.replace(/-----END PUBLIC KEY-----/g, '')
		.replace(/\s+/g, '');
	const binaryString = atob(pemBody);
	const keyBytes = new Uint8Array(binaryString.length);
	for (let i = 0; i < binaryString.length; i += 1) {
		keyBytes[i] = binaryString.charCodeAt(i);
	}

	msgManagerLicensePublicKeyPromise = crypto.subtle.importKey(
		'spki',
		keyBytes.buffer,
		{
			name: 'RSASSA-PKCS1-v1_5',
			hash: 'SHA-256'
		},
		false,
		['verify']
	);

	return msgManagerLicensePublicKeyPromise;
}

async function validateLicenseKey(licenseKey, showStatus = true) {
	const normalizedKey = normalizeLicenseKeyValue(licenseKey);
	if (!normalizedKey) {
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.notFound
		};
	}

	if (!normalizedKey.startsWith(MSG_MANAGER_LICENSE_PREFIX) && typeof APP_GUMROAD_PRODUCT_IDS !== 'undefined') {
		try {
			const gumroadProductIds = Array.isArray(APP_GUMROAD_PRODUCT_IDS)
				? APP_GUMROAD_PRODUCT_IDS
					.map((productId) => String(productId || '').trim())
					.filter(Boolean)
				: [];

			if (!gumroadProductIds.length) {
				return {
					valid: false,
					status: MSG_MANAGER_LICENSE_STATUS.invalid
				};
			}

			if (showStatus) setLicenseStatus(MSG_MANAGER_LICENSE_STATUS.connecting);
			let hadConnectionError = false;
			let validationError = '';

			for (const productId of gumroadProductIds) {
				const requestBody = new URLSearchParams();
				requestBody.set('product_id', productId);
				requestBody.set('license_key', normalizedKey);
				requestBody.set('increment_uses_count', 'false');

				const response = await fetch('https://api.gumroad.com/v2/licenses/verify', {
					method: 'POST',
					signal: AbortSignal.timeout(15000),
					body: requestBody
				});
				const responseText = await response.text();
				let responseData = null;
				try {
					responseData = JSON.parse(responseText);
				} catch (parseError) {
					hadConnectionError = true;
					validationError = response.ok ? parseError.message : responseText || `${response.status} ${response.statusText}`;
					continue;
				}
				if (!response.ok) {
					hadConnectionError = true;
					validationError = responseData?.message || `${response.status} ${response.statusText}`;
					continue;
				}

				if (responseData?.success === true) {
					const purchaseEmail = String(responseData?.purchase?.email || '').trim();
					return {
						valid: true,
						status: purchaseEmail
							? `${MSG_MANAGER_LICENSE_STATUS.gumroadValid} (${purchaseEmail})`
							: MSG_MANAGER_LICENSE_STATUS.gumroadValid,
						key: normalizedKey
					};
				}

				if (responseData?.success !== false) {
					hadConnectionError = true;
				}
				validationError = responseData?.message || responseText;
			}

			if (!hadConnectionError) {
				return {
					valid: false,
					status: MSG_MANAGER_LICENSE_STATUS.invalid,
					error: validationError
				};
			}

			return {
				valid: false,
				status: MSG_MANAGER_LICENSE_STATUS.connectionError,
				error: validationError
			};
		} catch (error) {
			return {
				valid: false,
				status: MSG_MANAGER_LICENSE_STATUS.connectionError,
				error: error?.message || String(error)
			};
		}

		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid
		};
	}

	const pattern = new RegExp(`^P-([A-Z0-9]{${MSG_MANAGER_LICENSE_MARKER.length}})-([A-Z0-9]{${MSG_MANAGER_LICENSE_PAYLOAD_LENGTH}})(?:[.]([A-F0-9]+)[.])?([A-F0-9]+)$`);
	const match = normalizedKey.match(pattern);
	if (!match) {
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid
		};
	}

	const marker = match[1];
	const encodedDetails = match[3];
	if (marker !== MSG_MANAGER_LICENSE_MARKER || (encodedDetails && encodedDetails.length % 2 !== 0)) {
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid
		};
	}

	const payload = encodedDetails ? match[2] + '.' + encodedDetails : match[2];
	const signatureHex = match[4];
	if (!signatureHex || signatureHex.length % 2 !== 0 || /[^0-9A-F]/i.test(signatureHex)) {
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid
		};
	}

	const signatureBytes = new Uint8Array(signatureHex.length / 2);
	for (let i = 0; i < signatureHex.length; i += 2) {
		signatureBytes[i / 2] = parseInt(signatureHex.slice(i, i + 2), 16);
	}

	let didVerify = false;
	let details;
	try {
		const publicKey = await getLicensePublicKey();
		const message = `${MSG_MANAGER_LICENSE_PREFIX}${marker}-${payload}`;
		didVerify = await crypto.subtle.verify(
			{
				name: 'RSASSA-PKCS1-v1_5'
			},
			publicKey,
			signatureBytes,
			new TextEncoder().encode(message)
		);
		if (didVerify && encodedDetails) {
			const bytes = Uint8Array.from(encodedDetails.match(/../g), pair => parseInt(pair, 16));
			details = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
			if (typeof details?.customer !== 'string' || !details.customer.trim()) {
				return { valid: false, status: MSG_MANAGER_LICENSE_STATUS.invalid };
			}
			if (Object.hasOwn(details, 'days') || Object.hasOwn(details, 'product')) {
				const { product, days, issuedAt, expiresAt } = details;
				if (product !== APP_SIGNED_LICENSE_PRODUCT ||
					!Number.isSafeInteger(days) || days < 0 ||
					!Number.isSafeInteger(issuedAt) || issuedAt <= 0 ||
					(days === 0 ? expiresAt !== null :
						!Number.isSafeInteger(expiresAt) || expiresAt !== issuedAt + days * 86400)) {
					return { valid: false, status: MSG_MANAGER_LICENSE_STATUS.invalid };
				}
				if (expiresAt !== null && Date.now() >= expiresAt * 1000) {
					return { valid: false, status: MSG_MANAGER_LICENSE_STATUS.invalid, error: 'This license has expired.' };
				}
			} else {
				// Το πλήθος δηλώνει τους όρους της άδειας. Δεν μετράμε εγκαταστάσεις ή χρήστες.
				const count = details.users ?? details.computers;
				if (!Number.isSafeInteger(count) || count < 1) {
					return { valid: false, status: MSG_MANAGER_LICENSE_STATUS.invalid };
				}
			}
		}
	} catch (error) {
		console.warn(`[License] Failed to verify license key: ${error?.stack || error?.message || String(error)}`);
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid,
			error: error?.message || String(error)
		};
	}

	if (!didVerify) {
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.invalid
		};
	}

	const customer = details?.customer === 'Ανώνυμος πελάτης' ? 'Anonymous' : details?.customer;
	return {
		valid: true,
		status: details
			? `${MSG_MANAGER_LICENSE_STATUS.valid} (${customer})`
			: MSG_MANAGER_LICENSE_STATUS.valid,
		key: normalizedKey
	};
}

function isLicenseValidationConnectionError(validationResult) {
	return validationResult?.status === MSG_MANAGER_LICENSE_STATUS.connectionError;
}

async function loadLicenseKeyIntoInput() {
	const licenseInput = document.getElementById('license-key-input');
	if (!licenseInput) {
		return;
	}

	try {
		const storedLicenseKey = await getStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY);
		const normalizedKey = normalizeLicenseKeyValue(storedLicenseKey);
		licenseInput.value = normalizedKey;
	} catch (error) {
		console.warn(`[License] Failed to load license key into input: ${error?.stack || error?.message || String(error)}`);
	}
}

async function refreshStoredLicenseStatus() {
	try {
		const storedLicenseKey = await getStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY);
		const normalizedKey = normalizeLicenseKeyValue(storedLicenseKey);
		const validationResult = await validateLicenseKey(normalizedKey);

		setLicenseStatus(validationResult.status, validationResult.error);
		if (!isLicenseValidationConnectionError(validationResult)) {
			await setStorageData('.skia/active.txt', validationResult.valid ? '1' : '0');
			document.dispatchEvent(new CustomEvent('license-status-changed', { detail: { licensed: validationResult.valid } }));
		}

		return validationResult;
	} catch (error) {
		console.warn(`[License] Failed to refresh stored license status: ${error?.stack || error?.message || String(error)}`);
		setLicenseStatus(MSG_MANAGER_LICENSE_STATUS.connectionError, error?.message || String(error));
		return {
			valid: false,
			status: MSG_MANAGER_LICENSE_STATUS.connectionError
		};
	}
}

async function saveLicenseKeyFromInput() {
	const licenseInput = document.getElementById('license-key-input');
	if (!licenseInput) {
		return;
	}

	try {
		const normalizedKey = normalizeLicenseKeyValue(licenseInput.value);
		const validationResult = await validateLicenseKey(normalizedKey);

		licenseInput.value = normalizedKey;
		setLicenseStatus(validationResult.status, validationResult.error);

		if (!normalizedKey) {
			await Promise.all([
				setStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY, ''),
				setStorageData('.skia/active.txt', '0')
			]);
		} else if (isLicenseValidationConnectionError(validationResult)) {
			await setStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY, normalizedKey);
		} else if (!validationResult.valid) {
			await Promise.all([
				setStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY, normalizedKey),
				setStorageData('.skia/active.txt', '0')
			]);
		} else {
			await Promise.all([
				setStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY, normalizedKey),
				setStorageData('.skia/active.txt', '1')
			]);
		}
		if (!isLicenseValidationConnectionError(validationResult)) {
			document.dispatchEvent(new CustomEvent('license-status-changed', { detail: { licensed: validationResult.valid } }));
		}
	} catch (error) {
		console.warn(`[License] Failed to save license key: ${error?.stack || error?.message || String(error)}`);
		setLicenseStatus(MSG_MANAGER_LICENSE_STATUS.connectionError, error?.message || String(error));
	}
}

async function refreshActiveLicenseIfNeeded() {
	const now = Date.now();

	try {
		const lastCheckValue = await getStorageData('.skia/license-check.txt');
		const lastCheckTimestamp = parseInt(String(lastCheckValue || '').trim(), 10);
		if (Number.isFinite(lastCheckTimestamp) && lastCheckTimestamp > 0 && (now - lastCheckTimestamp) < CHANNEL_CHECK_INTERVAL) {
			const [storedKey, active] = await Promise.all([
				getStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY),
				getStorageData('.skia/active.txt')
			]);
			const key = normalizeLicenseKeyValue(storedKey);
			if (key.startsWith(MSG_MANAGER_LICENSE_PREFIX) && key.includes('.')) {
				await refreshStoredLicenseStatus();
				return;
			}
			setLicenseStatus(String(active).trim() === '1'
				? (key.startsWith(MSG_MANAGER_LICENSE_PREFIX) ? MSG_MANAGER_LICENSE_STATUS.valid : MSG_MANAGER_LICENSE_STATUS.gumroadValid)
				: (key ? MSG_MANAGER_LICENSE_STATUS.invalid : MSG_MANAGER_LICENSE_STATUS.notFound));
			return;
		}

		const storedLicenseKey = await getStorageData(MSG_MANAGER_LICENSE_STORAGE_KEY);
		const validationResult = await validateLicenseKey(storedLicenseKey);
		if (isLicenseValidationConnectionError(validationResult)) {
			setLicenseStatus(validationResult.status, validationResult.error);
			await setStorageData('.skia/license-check.txt', String(now));
			return;
		}

		await Promise.all([
			setStorageData('.skia/active.txt', validationResult.valid ? '1' : '0'),
			setStorageData('.skia/license-check.txt', String(now))
		]);
		setLicenseStatus(validationResult.status, validationResult.error);
		document.dispatchEvent(new CustomEvent('license-status-changed', { detail: { licensed: validationResult.valid } }));
	} catch (error) {
		console.warn(`[License] Failed to refresh active license: ${error?.stack || error?.message || String(error)}`);
		setLicenseStatus(MSG_MANAGER_LICENSE_STATUS.connectionError, error?.message || String(error));
	}
}

function setupLicenseKeyPersistence() {
	const licenseInput = document.getElementById('license-key-input');
	for (const action of ['copy', 'cut', 'dragstart']) {
		licenseInput?.addEventListener(action, event => event.preventDefault());
	}
	let saveTimeoutId = 0;
	let lastSavedLicenseValue = null;

	function queueLicenseSave(immediate = false) {
		if (!licenseInput) {
			return;
		}

		const normalizedKey = normalizeLicenseKeyValue(licenseInput.value);
		licenseInput.value = normalizedKey;
		if (saveTimeoutId) {
			window.clearTimeout(saveTimeoutId);
			saveTimeoutId = 0;
		}
		if (normalizedKey === lastSavedLicenseValue) {
			return;
		}

		const runSave = () => {
			saveLicenseKeyFromInput()
				.then(() => {
					lastSavedLicenseValue = normalizeLicenseKeyValue(licenseInput.value);
				})
				.catch((error) => {
					console.warn(`[License] Auto-save handler failed: ${error?.stack || error?.message || String(error)}`);
				});
		};

		if (immediate) {
			runSave();
			return;
		}

		saveTimeoutId = window.setTimeout(runSave, 500);
	}

	if (licenseInput) {
		licenseInput.addEventListener('input', () => {
			const normalizedKey = normalizeLicenseKeyValue(licenseInput.value);
			licenseInput.value = normalizedKey;
			if (normalizedKey === lastSavedLicenseValue && normalizedKey.startsWith(MSG_MANAGER_LICENSE_PREFIX) && normalizedKey.includes('.')) {
				refreshStoredLicenseStatus();
			} else {
				setLicenseStatus(MSG_MANAGER_LICENSE_STATUS.notFound);
			}
			queueLicenseSave(false);
		});
		licenseInput.addEventListener('blur', () => {
			queueLicenseSave(true);
		});
	}

	const settingsButton = document.getElementById('settings-button');
	if (settingsButton) {
		settingsButton.addEventListener('click', () => {
			Promise.all([
				loadLicenseKeyIntoInput(),
				refreshStoredLicenseStatus()
			]).then(() => {
				if (licenseInput) {
					lastSavedLicenseValue = normalizeLicenseKeyValue(licenseInput.value);
				}
			}).catch((error) => {
				console.warn(`[License] Settings button handler failed: ${error?.stack || error?.message || String(error)}`);
			});
		});
	}
}

function demoIsActive(start) {
	const age = Date.now() - start;
	return Number.isSafeInteger(start) && age >= 0 && age < CHANNEL_CHECK_INTERVAL;
}

async function demoStartTime() {
	const path = '.skia/demo-start.txt';
	return navigator.locks.request(path, async () => {
		const saved = await getStorageData(path);
		const start = Number(saved ?? Date.now());
		if (!demoIsActive(start)) throw new Error(DEMO_EXPIRED_MESSAGE + ' Enter a valid license key to continue.');
		if (saved == null) await setStorageData(path, String(start));
		return start;
	});
}

function demoExpired(record) {
	return record?.licenseKey === DEMO_LICENSE_KEY && !demoIsActive(record.demoStartedAt);
}

function forgetChannel(today) {
	clearTimeout(channelRecords.get(today)?.timer);
	channelRecords.delete(today);
}

function scheduleChannelCheck(today) {
	const record = channelRecords.get(today);
	if (!record) return;
	clearTimeout(record.timer);
	if (record.licenseKey !== DEMO_LICENSE_KEY) return;
	if (demoExpired(record)) {
		if (!record.paused) {
			record.paused = true;
			document.dispatchEvent(new CustomEvent('channel-paused', { detail: today }));
		}
		if (activeChatSessionId === today) document.dispatchEvent(new CustomEvent('demo-expired', { detail: today }));
		return;
	}
	record.timer = setTimeout(() => scheduleChannelCheck(today),
		Math.max(1, record.demoStartedAt + CHANNEL_CHECK_INTERVAL - Date.now()));
}

async function ensureChannelLicense(today) {
	const record = channelRecords.get(today);
	if (!record) throw new Error('Unknown channel.');
	if (record.licenseKey === DEMO_LICENSE_KEY) {
		if (!demoExpired(record)) return;
		scheduleChannelCheck(today);
		throw new Error(DEMO_EXPIRED_MESSAGE);
	}
	const age = Date.now() - record.verifiedAt;
	if (age >= 0 && age < CHANNEL_CHECK_INTERVAL) return;
	if (!record.checking) {
		record.checking = verifyChannelKey(record.licenseKey).then(async () => {
			if (record !== channelRecords.get(today)) throw new Error('Channel changed.');
			await rememberChannel({ ...record, verifiedAt: Date.now(), checking: undefined });
		}).finally(() => { delete record.checking; });
	}
	await record.checking;
}

async function verifyChannelKey(value) {
	const key = normalizeLicenseKeyValue(value);
	if (!key || key === DEMO_LICENSE_KEY || /^\d{14}$/.test(key)) throw new Error('Enter a valid license key.');
	const result = await validateLicenseKey(key, false);
	if (!result.valid) throw new Error(result.error || result.status);
	return result.key;
}

async function acceptChannelUpgrade(today, value) {
	const record = channelRecords.get(today);
	if (record?.licenseKey !== DEMO_LICENSE_KEY) return;
	const licenseKey = await verifyChannelKey(value);
	await navigator.locks.request('channel-upgrade-' + today, async () => {
		const current = channelRecords.get(today);
		if (current !== record) {
			if (current?.licenseKey === licenseKey) return;
			throw new Error('Channel changed.');
		}
		await rememberChannel({ ...record, licenseKey, verifiedAt: Date.now(), paused: false });
		document.dispatchEvent(new CustomEvent('channel-upgraded', { detail: today }));
	});
}

async function upgradeDemo(today, value) {
	const record = channelRecords.get(today);
	if (!demoExpired(record) || record.creatorId !== await localPeerId) throw new Error('Only the channel creator can upgrade the demo.');
	await acceptChannelUpgrade(today, value);
}

async function verifyInvitationLicense(offer) {
	const { today, creationId, creatorId, createdAt, demoStartedAt } = offer;
	if (typeof creationId !== 'string' || !creationId || typeof creatorId !== 'string' ||
		!creatorId || !Number.isSafeInteger(createdAt)) throw new Error('Invalid channel details.');
	const existing = channelRecords.get(today);
	if (existing && (existing.creationId !== creationId || existing.creatorId !== creatorId)) {
		throw new Error('This ID belongs to another channel on this device.');
	}
	const demo = offer.licenseKey === DEMO_LICENSE_KEY;
	if (demo && (!demoIsActive(demoStartedAt) || (existing && existing.demoStartedAt !== demoStartedAt))) {
		throw new Error(DEMO_EXPIRED_MESSAGE);
	}
	if (existing && existing.licenseKey !== DEMO_LICENSE_KEY && existing.licenseKey !== offer.licenseKey) {
		throw new Error('The channel license does not match.');
	}
	const licenseKey = demo ? DEMO_LICENSE_KEY : await verifyChannelKey(offer.licenseKey);
	return { today, creationId, creatorId, createdAt, licenseKey, verifiedAt: Date.now(), demoStartedAt: demo ? demoStartedAt : null };
}

document.addEventListener('visibilitychange', () => {
	if (!document.hidden) {
		for (const today of channelRecords.keys()) scheduleChannelCheck(today);
	}
});

document.addEventListener('DOMContentLoaded', () => {
	refreshActiveLicenseIfNeeded().catch((error) => {
		console.warn(`[License] Refresh handler failed: ${error?.stack || error?.message || String(error)}`);
	});
	loadLicenseKeyIntoInput().catch((error) => {
		console.warn(`[License] Initial license input load failed: ${error?.stack || error?.message || String(error)}`);
	});
	setupLicenseKeyPersistence();
	setInterval(refreshActiveLicenseIfNeeded, CHANNEL_CHECK_INTERVAL);
}, { once: true });
