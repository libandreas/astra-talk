const APP_SIGNED_LICENSE_PRODUCT = 'astra';
const APP_GUMROAD_PRODUCT_IDS = ['w8HQJOjf9HmufgHwFSsp5g=='];
const DEMO_LICENSE_KEY = 'DEMO-24-HOURS';
const DEMO_EXPIRED_MESSAGE = 'The 24-hour demo has ended.';
const CHANNEL_LICENSE_REQUIRED_MESSAGE = 'A channel license is required.';

const CHANNEL_CHECK_INTERVAL = 24 * 60 * 60 * 1000;

// Local preview only. Disable this flag to skip the demo expiry screen.
const PREVIEW_DEMO_EXPIRED = false;
if (PREVIEW_DEMO_EXPIRED && /^(?:localhost|.*\.localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
	window.addEventListener('load', () => {
		setTimeout(() => document.dispatchEvent(new Event('preview-demo-expired')), 2000);
	}, { once: true });
}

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

async function validateLicenseKey(licenseKey) {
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

function demoIsActive(start) {
	const age = Date.now() - start;
	return Number.isSafeInteger(start) && age >= 0 && age < CHANNEL_CHECK_INTERVAL;
}

function forgetChannel(today) {
	clearTimeout(channelRecords.get(today)?.timer);
	channelRecords.delete(today);
}

async function verifyChannelKey(value) {
	const key = normalizeLicenseKeyValue(value);
	if (!key || key === DEMO_LICENSE_KEY) throw new Error('A valid license is required.');
	const result = await validateLicenseKey(key);
	if (!result.valid) throw new Error(result.error || result.status);
	return result.key;
}

function licenseEvents(history) {
	return history.filter(entry => entry.role === 'license');
}

function latestLicense(history) {
	return history.findLast(entry => entry.role === 'license');
}

function makeLicenseEvent(creationId, peerId, licenseKey, time) {
	return { role: 'license', action: 'activated', id: crypto.randomUUID(), creationId,
		peerId, licenseKey, sentAt: new Date(time).toISOString(), content: '' };
}

function licenseBlocked(record) {
	return !record?.license || !!record.error || (record.license.licenseKey === DEMO_LICENSE_KEY &&
		!demoIsActive(Date.parse(record.license.sentAt)));
}

function updateChannelStatus(record, error = '') {
	const { today, license } = record;
	if (channelRecords.get(today) !== record) return;
	clearTimeout(record.timer);
	const demo = license?.licenseKey === DEMO_LICENSE_KEY;
	record.error = error || (!license ? CHANNEL_LICENSE_REQUIRED_MESSAGE :
		demo && !demoIsActive(Date.parse(license.sentAt)) ? DEMO_EXPIRED_MESSAGE : '');
	if (record.error) {
		document.dispatchEvent(new CustomEvent('channel-paused', { detail: today }));
	} else {
		const due = (demo ? Date.parse(license.sentAt) : record.verifiedAt) + CHANNEL_CHECK_INTERVAL;
		record.timer = setTimeout(() => refreshChannelLicense(today), Math.max(1, due - Date.now()));
	}
	document.dispatchEvent(new CustomEvent('channel-license-changed', { detail: today }));
}

async function canSendChannelMessage(today) {
	try {
		await ensureChannelLicense(today);
		return activeChatSessionId === today;
	} catch (error) {
		const record = channelRecords.get(today);
		if (!record || !record.error || record.error !== error.message) throw error;
		if (activeChatSessionId === today) document.dispatchEvent(new CustomEvent('license-required', { detail: today }));
		return false;
	}
}

async function refreshChannelLicense(today) {
	try {
		await ensureChannelLicense(today);
	} catch (error) {
		if (error.message !== DEMO_EXPIRED_MESSAGE && error.message !== CHANNEL_LICENSE_REQUIRED_MESSAGE) trigger_error(error);
	}
}

async function ensureChannelLicense(today) {
	const record = channelRecords.get(today);
	if (!record) throw new Error('Unknown channel.');
	const event = record.license;
	if (!event || event.licenseKey === DEMO_LICENSE_KEY) {
		if (!licenseBlocked(record)) return;
		updateChannelStatus(record);
		throw new Error(record.error);
	}
	const age = Date.now() - record.verifiedAt;
	if (!record.error && age >= 0 && age < CHANNEL_CHECK_INTERVAL) return;
	if (!record.checking) {
		record.checking = verifyChannelKey(event.licenseKey).then(async () => {
			if (channelRecords.get(today) !== record || record.license !== event) return;
			const resume = !!record.error;
			record.verifiedAt = Date.now();
			updateChannelStatus(record);
			if (resume) document.dispatchEvent(new CustomEvent('channel-upgraded', { detail: today }));
			await saveChannelMetadata(record).catch(trigger_error);
		}, error => {
			if (record.license !== event) return;
			updateChannelStatus(record, error.message);
			throw error;
		}).finally(() => { delete record.checking; });
	}
	await record.checking;
	if (licenseBlocked(record)) throw new Error(record.error);
}

async function activateChannelLicense(today, value) {
	const record = channelRecords.get(today);
	const peerId = await localPeerId;
	if (!record || activeChatSessionId !== today) throw new Error('Channel changed.');
	const key = await verifyChannelKey(value);
	const { added } = await syncConversation(today, [], history => {
		if (!history.length || record !== channelRecords.get(today) || activeChatSessionId !== today) throw new Error('Channel changed.');
		const last = latestLicense(history);
		if (last?.licenseKey === key && !record.error) return [];
		return [makeLicenseEvent(record.creationId, peerId, key, Math.max(Date.now(), last ? Date.parse(last.sentAt) + 1 : 0))];
	});
	if (!added.length) return;
	document.dispatchEvent(new CustomEvent('send-group-message', { detail: { type: 'history-merge', today, messages: added } }));
}

async function verifyInvitationLicense(offer) {
	const { today, creationId, creatorId, createdAt, events } = offer;
	if (!creationId || !creatorId || !Number.isSafeInteger(createdAt) || !Array.isArray(events) ||
		!events.length || events.some(entry => entry.role !== 'license' || entry.creationId !== creationId)) {
		throw new Error('Invalid channel details.');
	}
	const existing = channelRecords.get(today);
	if (existing && existing.creationId !== creationId) throw new Error('This ID belongs to another channel on this device.');
	const license = latestLicense(events);
	const record = { today, creationId, creatorId, createdAt, license, verifiedAt: Date.now() };
	if (licenseBlocked(record)) throw new Error(DEMO_EXPIRED_MESSAGE);
	if (license.licenseKey !== DEMO_LICENSE_KEY) await verifyChannelKey(license.licenseKey);
	return record;
}

document.addEventListener('visibilitychange', () => {
	if (!document.hidden && activeChatSessionId) refreshChannelLicense(activeChatSessionId);
});

document.addEventListener('DOMContentLoaded', () => {
	const input = document.getElementById('license-key-input');
	const button = document.getElementById('activate-channel-license');
	function refresh() {
		const record = channelRecords.get(activeChatSessionId);
		const key = record?.license?.licenseKey;
		input.value = key && key !== DEMO_LICENSE_KEY ? key : '';
		input.disabled = button.disabled = !record;
		const status = document.getElementById('license-key-status');
		status.textContent = record?.error === DEMO_EXPIRED_MESSAGE ? 'Demo expired' :
			!key && (!record?.error || record.error === CHANNEL_LICENSE_REQUIRED_MESSAGE) ? 'No license key entered.' :
			record.error || (key === DEMO_LICENSE_KEY ? 'Demo active' : 'Valid license');
	}
	document.addEventListener('active-group-changed', refresh);
	document.addEventListener('channel-license-changed', ({ detail }) => {
		if (detail === activeChatSessionId) refresh();
	});
	button.addEventListener('click', async () => {
		const today = activeChatSessionId;
		button.disabled = input.readOnly = true;
		try {
			await activateChannelLicense(today, input.value);
			if (activeChatSessionId === today) closeSettingsPanelUI();
			trigger_correct('Channel license activated.');
		} catch (error) {
			trigger_error(error);
		} finally {
			input.readOnly = false;
			button.disabled = !activeChatSessionId;
		}
	});
	refresh();
});
