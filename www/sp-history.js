// πρώην chat-history.js
const ACTIVE_CHAT_SESSION_STORAGE_KEY = '.skia/today.htm';
const CHAT_SESSION_STORAGE_VERSION_KEY = '.skia/chat-session-storage-version.htm';
const CHAT_SESSION_STORAGE_VERSION = '1';
const MAX_CHAT_HISTORY_SESSIONS = 50;

let activeChatSessionId = '';
let openingInvitation = new URLSearchParams(location.search).has('pd') && new URLSearchParams(location.search).has('today');

function isValidChatSessionId(sessionId) {
	return /^\d{14}$/.test(String(sessionId || '').trim());
}


async function chatSessionExists(sessionId) {
	if (!isValidChatSessionId(sessionId)) {
		return false;
	}

	const payload = await getStorageData(getChatSessionJsonStorageKey(sessionId));
	return payload !== null && payload !== undefined;
}

async function createUniqueChatSessionId() {
	const now = Date.now();
	for (let offset = 0; offset < 60; offset += 1) {
		const sessionId = getTodayId(new Date(now + (offset * 1000)));
		if (!await chatSessionExists(sessionId)) {
			return sessionId;
		}
	}

	return getTodayId(new Date(now + 60000));
}

function setActiveChannelTitle(title) {
	const name = title?.trim() || 'New Channel';
	document.getElementById('conversation-title').textContent = name;
	document.getElementById('rename-channel-form').hidden = !activeChatSessionId;
	document.getElementById('current-channel-name').value = name;
	document.getElementById('leave-channel-title').textContent = activeChatSessionId ? name : 'channel';
}

function selectChatSession(sessionId, title) {
	activeChatSessionId = sessionId;
	setActiveChannelTitle(title);
	document.getElementById('active-group-date').textContent = formatChatHistoryDate(sessionId);
	document.dispatchEvent(new CustomEvent('active-group-changed', { detail: sessionId }));
}

async function activateChatSession(sessionId) {
	const oldKey = `.skia/map-positions-${sessionId}.json`;
	const saved = await getStorageData(oldKey);
	if (saved) {
		const fixes = Object.entries(saved).filter(([, fix]) => Number.isFinite(Date.parse(fix?.timestamp)) &&
			Number.isFinite(fix.latitude) && Number.isFinite(fix.longitude));
		await syncConversation(sessionId, fixes.map(([id, fix]) => locationMeasurement(id, fix)));
		await removeStorageData(oldKey);
	}
	selectChatSession(sessionId, await getChatHistoryTitle(sessionId));
	await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
}

async function createFirstChannel(name, title) {
	if (!name.trim() || !title.trim()) throw new Error('Enter your name and a channel name.');
	await navigator.locks.request('initialize-active-chat-session', async () => {
		if (activeChatSessionId || openingInvitation) return;
		const [existing] = await getStoredChatSessionIds();
		if (existing) return activateChatSession(existing);

		const sessionId = await createUniqueChatSessionId();
		await savePersonalProfile(sessionId, name, '');
		try {
			const creation = await makeMembershipEvent('created', sessionId);
			creation.title = title.trim();
			await setStorageData(getChatSessionJsonStorageKey(sessionId), markChatDays([creation]));
		} catch (error) {
			await removeStorageData(`.skia/profile-${sessionId}.json`).catch(trigger_error);
			throw error;
		}
		selectChatSession(sessionId, title.trim());
		document.dispatchEvent(new CustomEvent('channel-storage-created', { detail: sessionId }));
		await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
	});
}

async function initializeActiveChatSession() {
	let storedSessionId = String(await getStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY) || '').trim();
	const lastChannelExists = await chatSessionExists(storedSessionId);
	const legacyVehicle = await getStorageData('.skia/vehicle-type.txt');
	if (legacyVehicle != null) {
		if (lastChannelExists && !await hasStoredFile(`.skia/profile-${storedSessionId}.json`)) {
			await setStorageData(`.skia/profile-${storedSessionId}.json`, { displayName: '', vehicle: legacyVehicle });
		}
		await removeStorageData('.skia/vehicle-type.txt');
	}
	if (openingInvitation) return '';
	if (!lastChannelExists) {
		[storedSessionId] = await getStoredChatSessionIds();
	}
	if (storedSessionId) {
		await activateChatSession(storedSessionId);
		await setStorageData(CHAT_SESSION_STORAGE_VERSION_KEY, CHAT_SESSION_STORAGE_VERSION);
		await trimStoredChatSessions();
		console.log(`[ChatHistory] session-restored | sessionId=${storedSessionId}`);
		return storedSessionId;
	}

	document.dispatchEvent(new Event('channel-required'));
	return '';
}

async function ensureActiveChatSession() {
	if (activeChatSessionId) {
		return activeChatSessionId;
	}

	return navigator.locks.request('initialize-active-chat-session', async () => {
		return activeChatSessionId || initializeActiveChatSession();
	});
}



async function getActiveChatJsonStorageKey() {
	return getChatSessionJsonStorageKey(await ensureActiveChatSession());
}

async function chatSessionHasConversation(sessionId) {
	let payload = await getStorageData(getChatSessionJsonStorageKey(sessionId));
	if (typeof payload === 'string' && payload.trim()) {
		try {
			payload = JSON.parse(payload);
		} catch (error) {
			payload = [];
		}
	}

	return Array.isArray(payload) && payload.some(message => message?.role === 'user' || message?.role === 'assistant' || message?.role === 'membership');
}

async function removeChatSessionStorage(sessionId) {
	if (!isValidChatSessionId(sessionId)) return;
	const historyKey = getChatSessionJsonStorageKey(sessionId);
	await navigator.locks.request(historyKey, async () => {
		await removeChannelAttachments(sessionId);
		await removeStorageData(`.skia/transcription/${sessionId}`, { recursive: true });
		await removeStorageData(historyKey);
		await removeStorageData(`.skia/active-peers-${sessionId}.txt`);
	});
	await removeStorageData(`.skia/profile-${sessionId}.json`);
	const locationKey = `.skia/locations-${sessionId}.json`;
	await navigator.locks.request(locationKey, () => removeStorageData(locationKey));
}

async function getStoredChatSessionIds() {
	const sessionIds = new Set();
	const collectSessionId = (key) => {
		const match = String(key || '').replace(/\\/g, '/').match(/(?:^|\/)chat-(\d{14})\.json$/);
		if (match) {
			sessionIds.add(match[1]);
		}
	};


	for (const key of await listInternalStorageKeys()) {
		collectSessionId(key);
	}

	return Array.from(sessionIds).sort().reverse();
}

async function trimStoredChatSessions() {
	const sessionIds = await getStoredChatSessionIds();
	if (sessionIds.length <= MAX_CHAT_HISTORY_SESSIONS) {
		return;
	}

	const retainedSessionIds = sessionIds
		.filter((sessionId) => sessionId !== activeChatSessionId)
		.slice(0, MAX_CHAT_HISTORY_SESSIONS - 1);

	if (activeChatSessionId) {
		retainedSessionIds.push(activeChatSessionId);
	}

	const retainedSessionIdSet = new Set(retainedSessionIds);
	for (const sessionId of sessionIds) {
		if (retainedSessionIdSet.has(sessionId)) {
			continue;
		}

		await removeChatSessionStorage(sessionId);
		console.log(`[ChatHistory] session-trimmed | sessionId=${sessionId}`);
	}
}

async function removeInactiveEmptyChatSessions(sessionIds) {
	const retainedSessionIds = [];
	for (const sessionId of sessionIds) {
		if (sessionId === activeChatSessionId || await chatSessionHasConversation(sessionId)) {
			retainedSessionIds.push(sessionId);
			continue;
		}

		if (sessionId !== activeChatSessionId) {
			await removeChatSessionStorage(sessionId);
		}
	}

	return retainedSessionIds;
}

async function getChatHistoryTitle(sessionId) {
	const stored = await getStorageData(getChatSessionJsonStorageKey(sessionId));
	return channelTitleFromHistory(typeof stored === 'string' ? JSON.parse(stored) : stored || []);
}

function formatChatHistoryDate(sessionId) {
	const date = new Date(
		Number(sessionId.slice(0, 4)),
		Number(sessionId.slice(4, 6)) - 1,
		Number(sessionId.slice(6, 8)),
		Number(sessionId.slice(8, 10)),
		Number(sessionId.slice(10, 12)),
		Number(sessionId.slice(12, 14))
	);
	return date.toLocaleString([], {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

async function openChatSession(sessionId) {
	if (isChatSaving) return;
	await activateChatSession(sessionId);
	document.getElementById('chat-form').hidden = false;
	console.log(`[ChatHistory] session-open | sessionId=${sessionId}`);
	closeAllModalsAndResetButtons();
	trigger_correct(`Opened channel “${document.getElementById('conversation-title').innerHTML}”.`);
	await reloadChatFromStorage();
}

async function deleteChatSession(sessionId) {
	if (isChatSaving) return;
	if (!window.confirm('Leaving this conversation will remove it from your device. Other members may keep their copies.\n\nLeave this conversation?')) return;
	const title = await getChatHistoryTitle(sessionId);
	const departure = await makeMembershipEvent('removed', sessionId);
	const recipients = (await getStorageData(`.skia/connected-peers-${sessionId}.json`) || []).filter(id => id !== departure.peerId);
	if (recipients.length) {
		await setStorageData(`.skia/departure-${departure.id}.json`, { today: sessionId, departure, recipients });
	}
	await removeChatSessionStorage(sessionId);
	await removeStorageData(`.skia/connected-peers-${sessionId}.json`);
	await navigator.locks.request(`.skia/map-positions-${sessionId}.json`, () =>
		removeStorageData(`.skia/map-positions-${sessionId}.json`));
	document.dispatchEvent(new CustomEvent('group-left', { detail: sessionId }));
	console.log(`[ChatHistory] session-delete | sessionId=${sessionId} | wasActive=${sessionId === activeChatSessionId}`);

	if (sessionId === activeChatSessionId) {
		activeChatSessionId = '';
		document.dispatchEvent(new CustomEvent('active-group-changed', { detail: '' }));
		setActiveChannelTitle('');
		document.getElementById('active-group-date').textContent = '';
		await removeStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY);
		document.getElementById('chat-container').replaceChildren();
		await ensureActiveChatSession();
		await reloadChatFromStorage();
		closeAllModalsAndResetButtons();
	}

	await renderChatHistory();
	trigger_correct(`You left “${title}”.`);
}

async function renderChatHistory() {
	const historyBox = document.getElementById('channel-history-list');
	await ensureActiveChatSession();
	const sessionIds = await removeInactiveEmptyChatSessions(await getStoredChatSessionIds());
	document.getElementById('leave-channel-button').disabled = !activeChatSessionId;
	const list = document.createDocumentFragment();

	for (const sessionId of sessionIds) {
		const item = document.createElement('div');
		item.dataset.sessionId = sessionId;
		item.className = `chat-item${sessionId === activeChatSessionId ? ' selected' : ''}`;

		const openButton = document.createElement('a');
		openButton.href = '#';
		openButton.className = 'chat-link';
		openButton.addEventListener('click', (event) => {
			event.preventDefault();
			openChatSession(sessionId).catch(error => trigger_error(error));
		});

		const title = document.createElement('h3');
		title.textContent = await getChatHistoryTitle(sessionId);
		const date = document.createElement('small');
		date.textContent = formatChatHistoryDate(sessionId);
		openButton.append(title, date);

		const leaveButton = document.createElement('button');
		leaveButton.type = 'button';
		leaveButton.className = 'chat-delete';
		leaveButton.textContent = '🗑️';
		leaveButton.setAttribute('aria-label', `Delete ${title.textContent} from this device`);
		leaveButton.addEventListener('click', async () => {
			leaveButton.disabled = true;
			try {
				await deleteChatSession(sessionId);
			} catch (error) {
				trigger_error(error);
			} finally {
				leaveButton.disabled = false;
			}
		});
		item.append(openButton, leaveButton);
		list.appendChild(item);
	}
	historyBox.replaceChildren(list);
}

function setupChatHistoryButton() {
	const historyButton = document.getElementById('history-button');
	if (!historyButton || historyButton.dataset.chatHistoryBound === 'true') {
		return;
	}

	historyButton.dataset.chatHistoryBound = 'true';
	const leaveButton = document.getElementById('leave-channel-button');
	leaveButton.addEventListener('click', async () => {
		leaveButton.disabled = true;
		try {
			if (activeChatSessionId) await deleteChatSession(activeChatSessionId);
		} catch (error) {
			trigger_error(error);
		} finally {
			leaveButton.disabled = !activeChatSessionId;
		}
	});
	historyButton.addEventListener('click', async function (event) {
		event.preventDefault();
		const historyDiv = document.getElementById('historydiv');
		if (historyDiv?.classList.contains('open')) {
			closeAllModalsAndResetButtons();
			return;
		}

		openHistoryPanelUI();
	});
}

window.ensureActiveChatSession = ensureActiveChatSession;
window.getActiveChatJsonStorageKey = getActiveChatJsonStorageKey;
window.renderChatHistory = renderChatHistory;

window.addEventListener('load', setupChatHistoryButton);
