'use strict';

const qrBuildLog = `[QR] welcome.js build=20261213.10 | script=${document.currentScript.src}`;
console.info(qrBuildLog);
document.getElementById('debug-settings')?.addEventListener('toggle', event => {
	if (event.currentTarget.open) console.info(qrBuildLog);
});

const computerQr = document.getElementById('computer-qr');
const computerStatus = document.getElementById('computer-status');
let computerPeer;
let localPeerConnecting = false;
const connectUrl = document.getElementById('connect-url');
const connectDetails = document.getElementById('connect-peer-details');
let inviteSessionId = '';
const copyConnectUrl = document.getElementById('copy-connect-url');
let copyFeedbackTimer;

async function shareChannelInvitation(event) {
	event.preventDefault();
	if (!navigator.share) {
		trigger_error('Sharing is unavailable in this browser. Open Connect and copy the invitation link.');
		return;
	}
	try {
		const channel = await ensureActiveChatSession();
		if (!channel) return;
		await updateConnectQr();
		if (channel !== inviteSessionId || !connectUrl.value) return;
		await navigator.share({ url: connectUrl.value });
	} catch (error) {
		if (error.name !== 'AbortError') trigger_error(error);
	}
}

document.getElementById('share-connect-url').addEventListener('click', shareChannelInvitation);
document.getElementById('share-invitation').addEventListener('click', shareChannelInvitation);

/*
document.getElementById('manual-connect-form').addEventListener('submit', async event => {
	event.preventDefault();
	const input = document.getElementById('manual-connect-url');
	const button = event.currentTarget.querySelector('button');
	if (button.disabled) return;
	try {
		const url = new URL(input.value.trim());
		const app = new URL('index.html', location.href);
		if (url.origin !== app.origin || url.pathname !== app.pathname) throw new Error('Invalid channel invitation.');
		button.disabled = true;
		button.textContent = 'Connecting…';
		const detail = { url: url.href, manual: true };
		window.dispatchEvent(new CustomEvent('camera-invitation', { detail }));
		if (!detail.connection) throw new Error('Connection is not ready yet. Please try again.');
		await detail.connection;
		input.value = '';
	} catch (error) {
		trigger_error(error);
	} finally {
		button.disabled = false;
		button.textContent = 'Connect';
	}
});
*/

copyConnectUrl.addEventListener('click', async () => {
	if (!connectUrl.value) return;
	try {
		await navigator.clipboard.writeText(connectUrl.value);
		clearTimeout(copyFeedbackTimer);
		copyConnectUrl.textContent = '✔️';
		copyConnectUrl.setAttribute('aria-label', 'Link copied');
		copyFeedbackTimer = setTimeout(() => {
			copyConnectUrl.textContent = '📋';
			copyConnectUrl.setAttribute('aria-label', 'Copy link');
		}, 1000);
	} catch (error) {
		connectUrl.select();
		trigger_error(error);
	}
});

computerQr.addEventListener('load', () => {
	if (!computerQr.complete || !computerQr.naturalWidth || computerQr.currentSrc !== computerQr.src) return;
	computerQr.hidden = false;
});

computerQr.addEventListener('error', () => {
	if (!computerQr.hasAttribute('src')) return;
	computerQr.hidden = true;
	computerStatus.textContent = 'Could not load the QR code.';
});

async function channelInvitations(today, action) {
	const key = `.skia/invitations-${channelFileId(today)}.json`;
	return navigator.locks.request(key, async () => {
		const records = await getStorageData(key) || [];
		const active = records.find(record => record.status === 'active');
		if (active) {
			const stored = await getStorageData(getChatSessionJsonStorageKey(today));
			const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
			const joined = history.find(entry => entry.role === 'membership' && entry.action === 'joined' && entry.invitationId === active.id);
			if (joined) {
				Object.assign(active, { status: 'used', usedBy: joined.peerId, usedAt: joined.sentAt });
				await setStorageData(key, records);
			}
		}
		return action(records, key);
	});
}

async function updateConnectQr() {
	if (!inviteSessionId) {
		computerQr.hidden = true;
		computerQr.removeAttribute('src');
		connectDetails.hidden = true;
		connectUrl.value = '';
		computerStatus.textContent = 'Loading channel…';
		return;
	}
	const channel = inviteSessionId;
	try {
		await ensureChannelLicense(channel);
	} catch (error) {
		if (error.message === CHANNEL_LICENSE_REQUIRED_MESSAGE || error.message === DEMO_EXPIRED_MESSAGE) return;
		throw error;
	}
	if (channel !== inviteSessionId) return;
	const peerId = await localPeerId;
	const active = await channelInvitations(channel, async (records, key) => {
		let current = records.find(record => record.status === 'active');
		if (!current) {
			const createdAt = new Date().toISOString();
			current = { id: crypto.randomUUID(), token: crypto.randomUUID(), status: 'active', createdAt };
			records.push(current);
			await setStorageData(key, records);
		}
		return current;
	});
	if (channel !== inviteSessionId) return;
	const link = new URL('index.html', window.location.href);
	link.search = new URLSearchParams({ pd: peerId, today: channel, tk: active.token }).toString();
	if (connectUrl.value === link.href && !computerQr.hidden) return;
	connectUrl.value = link.href;
	connectDetails.hidden = false;
	computerQr.hidden = true;
	computerStatus.textContent = '';
	try {
		const qr = qrcode(0, 'L');
		qr.addData(link.href);
		qr.make();
		computerQr.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr.createSvgTag(4, 16));
	} catch (error) {
		computerStatus.textContent = 'Could not create QR code. ' + formatOriginalError(error);
	}
}

document.addEventListener('active-group-changed', event => {
	if (inviteSessionId !== event.detail) {
		computerQr.hidden = true;
		computerQr.removeAttribute('src');
		connectDetails.hidden = true;
		connectUrl.value = '';
	}
	inviteSessionId = event.detail;
	if (!licenseBlocked(channelRecords.get(inviteSessionId))) updateConnectQr().catch(trigger_error);
});

async function saveConnectedPeers(today, remotePeerId, received = []) {
	if (!Array.isArray(received) || !received.every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id))) {
		throw new Error('Invalid received peer list.');
	}
	const key = `.skia/connected-peers-${channelFileId(today)}.json`;
	return navigator.locks.request(key, async () => {
		const peers = await getStorageData(key) ?? [];
		if (!Array.isArray(peers)) throw new Error('Invalid group peer list.');
		const members = [...new Set([...peers, computerPeer.id, remotePeerId, ...received])].sort();
		if (members.length !== peers.length || members.some((id, i) => id !== peers[i])) {
			await setStorageData(key, members);
		}
		return members;
	});
}


async function makeMembershipEvent(action, today, inviter) {
	const peerId = await localPeerId;
	const displayName = (await readPersonalProfile(today)).displayName || peerId;
	const actor = inviter || { peerId, displayName };
	return { id: crypto.randomUUID(), role: 'membership', action, peerId, displayName,
		actorPeerId: actor.peerId, actorName: actor.displayName, sentAt: new Date().toISOString(), content: '' };
}

const links = new Map();
const replacementLinks = new Map();

let speaking;
function getChannelMemberPresence(today, id, self = computerPeer?.id) {
	const link = links.get(today + ':' + id);
	const online = id === self ? navigator.onLine && computerPeer?.open : isMemberReachable(link);
	const connecting = navigator.onLine && (id === self
		? localPeerConnecting
		: replacementLinks.has(today + ':' + id) || (link && (!link.ready ||
			(link.connection.open && (link.unresponsive || link.awaitingIceResponse)))));
	const state = online ? 'online' : connecting ? 'connecting' : 'offline';
	if (state === 'online') {
		const position = id === self ? (locationSharingEnabled ? latestPosition : null) : link.livePosition;
		const track = id === self
			? speaking?.today === today && speaking.stream.getAudioTracks()[0]
			: link.incomingVoiceTrack;
		if (track && track.readyState === 'live' && track.enabled && !track.muted) {
			return { dot: '🟣', status: 'is speaking', position };
		}
		return { dot: '🟢', status: 'is connected', position };
	}
	if (state === 'connecting') {
		const dot = document.createElement('i');
		dot.className = 'presence-connecting';
		dot.setAttribute('aria-hidden', 'true');
		// Keep the marker from this live connection while its presence check is pending.
		const checking = link?.ready && link.connection.open && link.unresponsive &&
			['connected', 'completed'].includes(link.connection.peerConnection?.iceConnectionState);
		return { dot, status: 'is connecting', position: checking ? link.livePosition : undefined };
	}
	return { dot: '⚪', status: 'is offline' };
}

function isMemberReachable(link) {
	if (!link?.ready || !link.connection.open) return false;
	const state = link.connection.peerConnection?.iceConnectionState;
	return !['failed', 'closed'].includes(state) && !link.awaitingIceResponse && !link.unresponsive;
}

async function refreshChannelMembers() {
	const today = activeChatSessionId;
	document.dispatchEvent(new CustomEvent('channel-member-presence-updated', { detail: today }));
	const list = document.getElementById('channel-member-list');
	if (!today) {
		list.replaceChildren();
		return;
	}
	const [stored, peers, self, personal] = await Promise.all([
		getStorageData(getChatSessionJsonStorageKey(today)), getStorageData(`.skia/connected-peers-${channelFileId(today)}.json`),
		localPeerId, readPersonalProfile(today)
	]);
	if (activeChatSessionId !== today) return;
	const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
	const members = currentMembers(history, peers || [], self);
	const rows = new Map();
	for (const item of Array.from(list.children)) {
		const button = item.firstElementChild;
		if (button?.dataset.channel === today && members.has(button.dataset.user)) {
			rows.set(button.dataset.user, button);
		} else {
			item.remove();
		}
	}
	for (const id of members.keys()) {
		let link = rows.get(id);
		if (!link) {
			const item = document.createElement('li');
			link = document.createElement('button');
			link.type = 'button';
			link.className = 'member-menu-trigger';
			link.dataset.user = id;
			link.dataset.channel = today;
			link.setAttribute('aria-expanded', 'false');
			const caption = document.createElement('div');
			const arrow = document.createElement('span');
			arrow.setAttribute('aria-hidden', 'true');
			link.append(caption, arrow);
			link.addEventListener('click', () => openMemberProfile(id, today, link));
			item.append(link);
			list.append(item);
		}
		const name = channelMemberLabel(today, id, self, personal, history, members);
		const { dot, status } = getChannelMemberPresence(today, id, self);
		link.firstElementChild.replaceChildren(dot, ` ${name}`);
		const role = history.some(entry => entry.role === 'membership' && entry.action === 'created' && entry.peerId === id) ? 'Creator' : 'Member';
		link.title = `${name} · ${role}`;
		link.setAttribute('aria-label', `${name} ${status}.`);
		if (link.getAttribute('aria-expanded') === 'true') openMemberProfile(id, today, link, true);
	}
}
async function openMemberProfile(user, today, trigger = null, refresh = false) {
	if (!trigger) {
		document.getElementById('menud').click();
		await refreshChannelMembers();
		trigger = Array.from(document.querySelectorAll('.member-menu-trigger')).find(button => button.dataset.user === user && button.dataset.channel === today);
		if (!trigger) {
			const item = document.createElement('li');
			trigger = document.createElement('button');
			trigger.type = 'button';
			trigger.className = 'member-menu-trigger';
			trigger.textContent = '👤 Member';
			const arrow = document.createElement('span');
			arrow.setAttribute('aria-hidden', 'true');
			trigger.append(arrow);
			trigger.onclick = () => openMemberProfile(user, today, trigger);
			item.append(trigger);
			document.getElementById('channel-member-list').append(item);
		}
	}
	let panel = trigger.nextElementSibling;
	const expanded = refresh || trigger.getAttribute('aria-expanded') !== 'true';
	trigger.setAttribute('aria-expanded', String(expanded));
	if (!panel) {
		panel = document.createElement('div');
		panel.className = 'member-menu-options';
		panel.id = 'member-options-' + crypto.randomUUID();
		panel.innerHTML = `
			<button type="button" data-action="locate" disabled><span aria-hidden="true">📍</span>Locate</button>
			<a data-action="location" target="_blank" rel="noopener"><span aria-hidden="true">🗺️</span>Directions</a>
			<button type="button" data-action="remove"><span aria-hidden="true">👤</span>Remove Member</button>
			<button type="button" data-action="block"><span aria-hidden="true">🚫</span><span>Permanent Block</span></button>
		`;
		trigger.setAttribute('aria-controls', panel.id);
		trigger.after(panel);
	}
	panel.classList.toggle('open', expanded);
	panel.inert = !expanded;
	const visit = Symbol();
	panel.visit = visit;
	if (!expanded) return;
	const removeButton = panel.querySelector('[data-action="remove"]');
	const blockButton = panel.querySelector('[data-action="block"]');
	const locationLink = panel.querySelector('[data-action="location"]');
	const locateButton = panel.querySelector('[data-action="locate"]');
	if (!refresh) {
		locateButton.disabled = true;
		locationLink.removeAttribute('href');
		locationLink.setAttribute('aria-disabled', 'true');
		removeButton.disabled = blockButton.disabled = true;
	}
	try {
		const [self, stored, peers, personal] = await Promise.all([
			localPeerId, today && getStorageData(getChatSessionJsonStorageKey(today)),
			today && getStorageData(`.skia/connected-peers-${channelFileId(today)}.json`), readPersonalProfile(today)
		]);
		if (!panel.isConnected || panel.visit !== visit) return;
		if (today && stored == null) throw new Error('Channel unavailable on this device.');
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
		const name = (user === self ? personal?.displayName : links.get(today + ':' + user)?.profile?.displayName)
			|| latestMemberDetails(history, user)?.displayName || user;
		if (!today) throw new Error('No active channel.');
		const members = currentMembers(history, peers || [], self);
		const blocked = isChannelBlocked(history, user);
		if (!members.has(self)) throw new Error('You are not a member of this channel.');
		const position = sharedChannelPosition(history, user);
		locateButton.disabled = !position || getChannelMemberPresence(today, user, self).dot !== '🟢';
		locateButton.onclick = () => document.dispatchEvent(new CustomEvent('locate-channel-member', {
			detail: { today, user, position }
		}));
		if (position) {
			locationLink.href = 'https://www.google.com/maps/dir/?' + new URLSearchParams({
				api: '1', destination: `${position.latitude},${position.longitude}`
			});
			locationLink.removeAttribute('aria-disabled');
		} else {
			locationLink.removeAttribute('href');
			locationLink.setAttribute('aria-disabled', 'true');
		}
		removeButton.disabled = blocked || !members.has(user);
		blockButton.disabled = user === self || (!blocked && !members.has(user));
		blockButton.firstElementChild.textContent = blocked ? '🔓' : '🚫';
		blockButton.lastElementChild.textContent = blocked ? 'Unblock Member' : 'Permanent Block';
		removeButton.onclick = blockButton.onclick = async event => {
			const removeOnly = event.currentTarget === removeButton;
			if (removeOnly && user === self) {
				removeButton.disabled = true;
				try {
					await deleteChatSession(today);
				} catch (error) {
					trigger_error(error);
				} finally {
					removeButton.disabled = blocked || !members.has(user);
				}
				return;
			}
			if (removeOnly && !window.confirm(`Remove ${name} from this channel?`)) return;
			if (!removeOnly && !blocked && !window.confirm(`Permanently block ${name} from this channel? The member will be removed, and new connections from this member will be rejected.`)) return;
			removeButton.disabled = blockButton.disabled = true;
			try {
				const knownPeers = await getStorageData(`.skia/connected-peers-${channelFileId(today)}.json`) || [];
				const actorName = (await readPersonalProfile(today)).displayName || self;
				const { added } = await syncConversation(today, [], records => {
					const active = currentMembers(records, knownPeers, self);
					if (!active.has(self) || !records.length) throw new Error('Channel unavailable.');
					if (isChannelBlocked(records, user) !== blocked) throw new Error('Membership has changed. Reopen the profile.');
					if (!blocked && !active.has(user)) throw new Error('This user has already left.');
					const record = {
						role: 'membership', peerId: user, displayName: latestMemberDetails(records, user)?.displayName || user,
						actorPeerId: self, actorName,
						sentAt: new Date(Math.max(Date.now(), (Date.parse(records.at(-1)?.sentAt) || 0) + 1)).toISOString(), content: ''
					};
					const id = crypto.randomUUID();
					if (removeOnly) return [{ ...record, id, action: 'removed' }];
					return blocked ? [{ ...record, id, action: 'unblocked' }] : [
						{ ...record, id: id + '-1', action: 'removed' },
						{ ...record, id: id + '-2', action: 'blocked' }
					];
				});
				if (!added.length) throw new Error('Membership was not changed.');
				document.dispatchEvent(new CustomEvent('send-group-message', { detail: { type: 'history-merge', today, messages: added } }));
				if (panel.visit === visit) {
					panel.classList.remove('open');
					panel.inert = true;
					trigger.setAttribute('aria-expanded', 'false');
					closeAllModalsAndResetButtons();
				}
				trigger_correct(name + (removeOnly ? ' was removed from the channel.' : blocked ? ' was unblocked.' : ' was permanently blocked.'));
				if (activeChatSessionId === today) await Promise.all([refreshChannelMembers(), reloadChatFromStorage()]);
			} catch (error) {
				trigger_error(error);
				if (panel.visit === visit) {
					removeButton.disabled = blocked || !members.has(user);
					blockButton.disabled = user === self || (!blocked && !members.has(user));
				}
			}
		};
	} catch (error) {
		if (panel.visit === visit) {
			panel.classList.remove('open');
			panel.inert = true;
			trigger.setAttribute('aria-expanded', 'false');
		}
		trigger_error(error);
	}
}

for (const event of ['active-group-changed', 'chat-done', 'username-saved', 'channel-storage-created']) {
	document.addEventListener(event, refreshChannelMembers);
}
document.addEventListener('channel-locations-updated', ({ detail: today }) => {
	if (today !== activeChatSessionId) return;
	for (const trigger of document.querySelectorAll('#channel-member-list .member-menu-trigger[aria-expanded="true"]')) {
		if (trigger.dataset.channel === today) openMemberProfile(trigger.dataset.user, today, trigger, true);
	}
});

const localPeerId = (async () => {
	try {
		return await navigator.locks.request('skia-peer-identity', async () => {
			const stored = await getStorageData('.skia/host-peer-id.txt');
			if (stored) return stored;
			const id = crypto.randomUUID();
			await setStorageData('.skia/host-peer-id.txt', id);
			return id;
		});
	} catch (error) {
		trigger_error(error);
		return crypto.randomUUID();
	}
})();

async function deliverGroupMessage(packet, source) {
	const { today, message } = packet;
	if (!isValidChatSessionId(today) || !message?.id || message.role !== 'user') return;
	if (source === 'local') message.sentAt ??= new Date().toISOString();
	const { added } = await syncConversation(today, [message]);
	if (!added.length) return;
	const self = await localPeerId;
	if (source === 'local' && message.peerId === self) {
		document.dispatchEvent(new CustomEvent('send-group-message', { detail: packet }));
	}
	for (const entry of added) queueTranscription(today, entry, self);
	if (activeChatSessionId !== today) return;
	await reloadChatFromStorage(source === 'peer' ? message.id : null, source === 'local')
		.catch(error => trigger_error(error));
}

const presenceBeep = document.getElementById('presence-beep');
presenceBeep.checked = localStorage.getItem('astra-presence-beep') === 'on';
presenceBeep.addEventListener('change', () => {
	localStorage.setItem('astra-presence-beep', presenceBeep.checked ? 'on' : 'off');
	if (presenceBeep.checked && voiceOutput.state === 'suspended') {
		voiceOutput.resume().catch(error => trigger_warning(error.message));
	}
});
const enableVoice = document.getElementById('enable-channel-audio');
const voiceStatus = document.getElementById('channel-audio-status');
function updateAutoplayStatus() {
	console.info(`[RTC audio] state=${voiceOutput.state}`);
	const enabled = voiceOutput.state === 'running' && !channelPlayer.paused;
	enableVoice.disabled = enabled;
	voiceStatus.hidden = !enabled;
}
voiceOutput.addEventListener('statechange', updateAutoplayStatus);
channelPlayer.addEventListener('playing', updateAutoplayStatus);
channelPlayer.addEventListener('pause', updateAutoplayStatus);
updateAutoplayStatus();
enableVoice.onclick = () => startChannelAudio().catch(error => trigger_warning(error.message));


async function startComputerPeer() {
	const turnMode = document.getElementById('turn-mode');
	const turnDescription = document.getElementById('turn-description');
	const turnStatus = document.getElementById('turn-status');
	const modeKey = 'astra-turn-mode';
	const defaults = window.peerjs.util.defaultConfig;
	const descriptions = {
		auto: 'Prefer a direct connection and use TURN if needed.',
		none: 'Do not use a TURN server on this device.',
		required: 'Always connect through TURN.'
	};
	const options = {};
	function updateTurnStatus() {
		if (!turnStatus) return;
		const routes = new Set();
		for (const link of links.values()) {
			if (link.connection.open && link.turnRoute) routes.add(link.turnRoute);
		}
		turnStatus.textContent = routes.size ? 'Current connections: ' + [...routes].join(', ') : 'No active connection.';
	}
	function configureTurn(mode) {
		// Browser-side encoding is reversible. Never use it for server secrets.
		const decode = parts => String.fromCharCode(...parts.flat().map(value => value / 17));
		const turnUser = [[816, 816, 816, 816, 816, 816, 816, 816, 850], [833, 833, 850, 901, 952, 884, 867, 833, 833]];
		const turnPassword = [[1751, 2040, 1972, 867, 901, 1649, 1360, 1938, 1343, 850, 850, 1479, 2006, 1428], [1785, 1666, 952, 1785, 1887, 2023, 1156, 1479, 1411, 1768, 816, 1139, 1173, 1037]];
		const configuredServers = [
			{ urls: 'stun:stun.l.google.com:19302' },
			// PeerJS discontinued its public TURN service.
			// { urls: [
			// 	'turn:eu-0.turn.peerjs.com:3478',
			// 	'turn:us-0.turn.peerjs.com:3478'
			// ], username: 'peerjs', credential: 'peerjsp' },
		];
		if (turnUser.length && turnPassword.length) {
			configuredServers.push({
				urls: [
					'turn:free.expressturn.com:3478?transport=udp',
					'turn:free.expressturn.com:3478?transport=tcp'
				],
				username: decode(turnUser),
				credential: decode(turnPassword)
			});
		}
		const iceServers = configuredServers.flatMap(server => {
			const urls = [server.urls].flat().filter(url => {
				const relay = /^turns?:/i.test(url);
				return mode === 'auto' || (mode === 'required' ? relay : !relay);
			});
			return urls.length ? [{ ...server, urls }] : [];
		});
		options.config = { ...defaults, iceServers, iceTransportPolicy: mode === 'required' ? 'relay' : 'all' };
		if (computerPeer) computerPeer.options.config = options.config;
		if (turnMode) {
			const turnServers = iceServers.flatMap(server => server.urls).filter(url => /^turns?:/i.test(url));
			turnMode.value = mode;
			turnDescription.textContent = descriptions[mode] + ' Applies to new connections.' +
				(turnServers.length ? ' Configured TURN servers: ' + turnServers.join(', ') :
					mode === 'required' ? ' No TURN server configured. New connections cannot open.' :
					mode === 'auto' ? ' No TURN server configured. Direct connections only.' : '');
			updateTurnStatus();
		}
		console.info(`[ICE] TURN mode=${mode}`);
	}
	const savedMode = localStorage.getItem(modeKey);
	configureTurn(Object.hasOwn(descriptions, savedMode) ? savedMode :
		new URLSearchParams(location.search).get('turn-test') === 'direct' ? 'none' : 'auto');
	turnMode?.addEventListener('change', () => {
		configureTurn(turnMode.value);
		try { localStorage.setItem(modeKey, turnMode.value); }
		catch (error) { trigger_error(error); }
	});
	const ownerKey = 'astra-talk-active-peer-tab';
	const releasedKey = ownerKey + '-released';
	const tabId = crypto.randomUUID();
	let retired = false;
	let suspended = false;
	let idConflicts = 0;
	let retryTimer;
	let retryDelay = 250;
	let networkTimer;
	const memberRetryTimers = new Map();
	const memberFailures = new Map();
	function retryState(today, remoteId) {
		const key = channelFileId(today) + ':' + remoteId;
		if (!memberFailures.has(key)) {
			try {
				memberFailures.set(key, JSON.parse(localStorage.getItem('astra-peer-retry-' + key)));
			} catch (error) {
				memberFailures.set(key, null);
				trigger_error(error);
			}
		}
		return memberFailures.get(key);
	}
	function saveRetryState(today, remoteId, state) {
		const key = channelFileId(today) + ':' + remoteId;
		memberFailures.set(key, state);
		try {
			if (state) localStorage.setItem('astra-peer-retry-' + key, JSON.stringify(state));
			else localStorage.removeItem('astra-peer-retry-' + key);
		} catch (error) {
			trigger_error(error);
		}
	}
	function scheduleMemberRetry(today, remoteId, delay) {
		const key = today + ':' + remoteId;
		if (retired || memberRetryTimers.has(key)) return;
		memberRetryTimers.set(key, setTimeout(() => {
			memberRetryTimers.delete(key);
			if (!retired && navigator.onLine && computerPeer.open && !links.has(key)) void connectMember(today, remoteId);
		}, delay));
	}
	function recordMemberFailure(today, remoteId) {
		const previous = retryState(today, remoteId);
		const now = Date.now();
		const since = previous?.since ?? now;
		const count = (previous?.count ?? 0) + 1;
		const delay = now - since >= 2 * 86400000 ? 3600000 : [30000, 120000, 600000][count - 1] ?? 1800000;
		saveRetryState(today, remoteId, { since, count, next: now + delay });
		console.info(`[Peers] Retry scheduled: channel=[private], remote=${remoteId}, failures=${count}, delayMs=${delay}`);
		scheduleMemberRetry(today, remoteId, delay);
	}
	let invitation;
	const pendingDepartures = new Map();
	const connectionCleanup = new WeakMap();
	function closeConnection(connection) {
		const rtc = connection.peerConnection;
		const cleanup = connectionCleanup.get(connection);
		if (cleanup) {
			connectionCleanup.delete(connection);
			try { cleanup(); }
			catch (error) { console.error(`[Peers] Cleanup failed: id=${connection.connectionId} ${error.stack || error.message}`); }
		}
		try {
			connection.close();
		} catch (error) {
			console.error(`[Peers] Close failed: id=${connection.connectionId} code=${error.code ?? ''} ${error.message}`);
		} finally {
			if (rtc) {
				if (rtc.signalingState !== 'closed') {
					try { rtc.close(); }
					catch (error) { console.error(`[ICE] id=${connection.connectionId} code=${error.code ?? ''} ${error.message}`); }
				}
				console.info(`[ICE] id=${connection.connectionId} stage=close signaling=${rtc.signalingState} connection=${rtc.connectionState}`);
			}
		}
	}
	function destroyPeer(reason) {
		if (!computerPeer) return;
		// Η close αφαιρεί τη σύνδεση από τη λίστα του PeerJS κατά τη διάσχιση.
		const connections = new Set(Object.values(computerPeer.connections).flat());
		for (const link of [...replacementLinks.values(), ...links.values()]) {
			connections.add(link.connection);
			try {
				link.finish(reason, !retired && !link.ready && link.fromQr);
			} catch (error) {
				console.error(`[Peers] Cleanup failed: id=${link.connection.connectionId} ${error.stack || error.message}`);
			}
		}
		for (const done of [...pendingDepartures.values()]) done();
		for (const connection of connections) {
			if (connection.provider || connection.peerConnection) closeConnection(connection);
		}
		computerPeer.destroy();
	}
	function releasePeer() {
		if (retired) return;
		retired = true;
		localPeerConnecting = false;
		clearTimeout(networkTimer);
		clearTimeout(retryTimer);
		for (const timer of memberRetryTimers.values()) clearTimeout(timer);
		memberRetryTimers.clear();
		const reason = 'The active window changed or closed.';
		try {
			finishInvitation(invitation, new Error(reason));
			destroyPeer(reason);
		} finally {
			if (computerPeer && !computerPeer.destroyed) computerPeer.destroy();
			localStorage.setItem(releasedKey, tabId);
			console.info('[Peers] Previous window released signaling.');
		}
	}
	window.addEventListener('storage', event => {
		if (event.key === ownerKey && localStorage.getItem(ownerKey) !== tabId) releasePeer();
	});
	window.addEventListener('pagehide', event => {
		if (!event.persisted) return releasePeer();
		suspended = true;
		clearTimeout(retryTimer);
		retryTimer = undefined;
		if (computerPeer?.open) computerPeer.disconnect();
	});
	const previousOwner = localStorage.getItem(ownerKey);
	// A closed or frozen window may never acknowledge the handover.
	const handover = previousOwner && previousOwner !== localStorage.getItem(releasedKey)
		? new Promise(resolve => {
			function complete(event) {
				if (event && (event.key !== releasedKey || event.newValue !== previousOwner)) return;
				clearTimeout(timer);
				window.removeEventListener('storage', complete);
				console.info(`[Peers] Window handover acknowledged=${Boolean(event)}`);
				resolve();
			}
			const timer = setTimeout(complete, 350);
			window.addEventListener('storage', complete);
		}) : null;
	localStorage.setItem(ownerKey, tabId);
	localPeerConnecting = true;
	const peerId = await localPeerId;
	if (handover) await handover;
	if (retired || localStorage.getItem(ownerKey) !== tabId) return;
	console.warn(`[Peers] Starting signaling: peer=${peerId}, online=${navigator.onLine}, hidden=${document.hidden}`);
	computerPeer = new Peer(peerId, options);
	function sendVoice(link) {
		if (!speaking || link.today !== speaking.today || !link.ready || !link.connection.open || link.outgoingVoice) return;
		const call = computerPeer.call(link.connection.peer, speaking.stream, {
			metadata: { today: link.today, voiceId: speaking.id }
		});
		link.outgoingVoice = call;
		call?.on('error', error => console.warn(`[Voice] Call failed: ${error.message}`));
	}
	document.addEventListener('channel-voice-start', ({ detail }) => {
		speaking = { ...detail, id: crypto.randomUUID() };
		refreshChannelMembers();
		for (const link of links.values()) sendVoice(link);
	});
	document.addEventListener('channel-voice-stop', ({ detail }) => {
		if (!speaking || detail !== speaking.stream) return;
		for (const link of links.values()) {
			if (!link.outgoingVoice) continue;
			if (link.connection.open) link.connection.send({ type: 'voice-stop', today: link.today, voiceId: speaking.id });
			link.outgoingVoice.close();
			link.outgoingVoice = null;
		}
		speaking = null;
		refreshChannelMembers();
	});
	function receiveCall(call) {
		const { today, voiceId } = call.metadata || {};
		const link = links.get(today + ':' + call.peer);
		if (!voiceId || !link?.ready || !link.connection.open || link.lastVoiceStop === voiceId) return call.close();
		link.endIncomingVoice?.();
		let stopPlayer;
		function endVoice() {
			if (link.endIncomingVoice !== endVoice) return;
			link.endIncomingVoice = null;
			const track = link.incomingVoiceTrack;
			if (track) {
				track.removeEventListener('mute', refreshChannelMembers);
				track.removeEventListener('unmute', refreshChannelMembers);
				track.removeEventListener('ended', endVoice);
				link.incomingVoiceTrack = null;
			}
			if (today === activeChatSessionId) refreshChannelMembers();
			stopPlayer?.();
			call.close();
		}
		link.incomingVoiceId = voiceId;
		link.endIncomingVoice = endVoice;
		call.on('stream', stream => {
			if (link.endIncomingVoice !== endVoice) return;
			const track = stream.getAudioTracks()[0];
			if (!track || track.readyState === 'ended') return endVoice();
			link.incomingVoiceTrack = track;
			track.addEventListener('mute', refreshChannelMembers);
			track.addEventListener('unmute', refreshChannelMembers);
			track.addEventListener('ended', endVoice, { once: true });
			if (today === activeChatSessionId) {
				stopPlayer = playVoice(stream);
				refreshChannelMembers();
			}
		});
		call.on('close', endVoice);
		call.on('error', endVoice);
		call.answer();
	}
	refreshChannelMembers();
	let sendingDepartures = false;
	async function sendPendingDepartures() {
		if (retired || !computerPeer.open || sendingDepartures) return;
		const sender = computerPeer;
		sendingDepartures = true;
		try {
			for (const key of (await listInternalStorageKeys()).filter(key => key.startsWith('.skia/departure-'))) {
				try {
					const pending = await getStorageData(key);
					if (retired || sender !== computerPeer || !sender.open) break;
					if (!isValidChatSessionId(pending?.today) || !pending.creationId) continue;
					const remaining = await Promise.all(pending.recipients.map(remoteId => new Promise(resolve => {
						let connection;
						let timer;
						let settled = false;
						function done(result = remoteId, error) {
							if (settled) return;
							settled = true;
							clearTimeout(timer);
							pendingDepartures.delete(connection);
							if (error) console.error(`[Peers] Departure failed: remote=${remoteId} code=${error.code ?? error.type ?? ''} ${error.message}`);
							resolve(result);
							if (connection) closeConnection(connection);
						}
						try {
							connection = sender.connect(remoteId, { reliable: true, metadata: { departure: true, today: pending.today, creationId: pending.creationId } });
							pendingDepartures.set(connection, done);
							timer = setTimeout(() => done(remoteId, new Error('Departure timed out after 10 seconds.')), 10000);
							connection.once('open', () => {
								try { connection.send(withoutLegacyVehicle(pending.departure)); }
								catch (error) { done(remoteId, error); }
							});
							connection.on('data', ack => { if (ack === pending.departure.id) done(null); });
							connection.once('close', () => done());
							connection.once('error', error => done(remoteId, error));
						} catch (error) {
							done(remoteId, error);
						}
					})));
					pending.recipients = remaining.filter(Boolean);
					if (pending.recipients.length) await setStorageData(key, pending);
					else await removeStorageData(key);
				} catch (error) {
					console.error(`[Peers] Departure queue: key=${key} ${error.stack || error.message}`);
				}
			}
		} finally {
			sendingDepartures = false;
		}
	}
	document.addEventListener('group-left', sendPendingDepartures);
	setInterval(sendPendingDepartures, 60000);
	let locationUpdateId;
	const awaitingLocationReceipt = new Set();
	async function publishLocation(recipients = links.values()) {
		for (const link of recipients) {
			const position = await getSharedPosition(link.today);
			const details = position ? await readPersonalProfile(link.today) : null;
			if (link.ready && link.connection.open) link.connection.send({
				type: 'live-location', today: link.today, position: locationSharingEnabled && position || null, ...details,
				updateId: awaitingLocationReceipt.has(link) ? locationUpdateId : undefined
			});
		}
	}
	let sharingLocation = false;
	document.addEventListener('local-location-changed', ({ detail }) => {
		const enabled = locationSharingEnabled;
		if (enabled !== sharingLocation || detail?.notify) {
			sharingLocation = enabled;
			awaitingLocationReceipt.clear();
			locationUpdateId = crypto.randomUUID();
			if (detail?.notify) {
				for (const link of links.values()) {
					if (link.ready && link.connection.open) awaitingLocationReceipt.add(link);
				}
			}
		}
		publishLocation();
	});
	document.addEventListener('username-saved', async ({ detail: today }) => {
		const { displayName } = await readPersonalProfile(today);
		for (const link of links.values()) {
			if (link.today !== today) continue;
			if (link.ready && link.connection.open) link.connection.send({ type: 'profile-name', today: link.today, displayName });
		}
		if (locationSharingEnabled) publishLocation();
	});
	setInterval(() => {
		if (locationSharingEnabled || awaitingLocationReceipt.size) publishLocation();
	}, 30000);
	document.addEventListener('channel-paused', ({ detail: today }) => {
		for (const link of [...links.values(), ...replacementLinks.values()]) {
			if (link.today === today && link.ready) closeConnection(link.connection);
		}
		if (inviteSessionId === today) {
			connectUrl.value = '';
			computerQr.hidden = connectDetails.hidden = true;
		}
	});
	document.addEventListener('channel-upgraded', ({ detail: today }) => {
		if (inviteSessionId === today) updateConnectQr().catch(trigger_error);
		for (const [key, timer] of memberRetryTimers) {
			if (!key.startsWith(today + ':')) continue;
			clearTimeout(timer);
			memberRetryTimers.delete(key);
			saveRetryState(today, key.slice(today.length + 1), null);
		}
		void reconnectChannel(today);
	});
	document.addEventListener('group-left', ({ detail: today }) => {
		for (const [key, link] of links) {
			if (link.today !== today) continue;
			links.delete(key);
			closeConnection(link.connection);
		}
		updateTurnStatus();
		refreshChannelMembers();
	});
	document.addEventListener('send-group-message', ({ detail }) => {
		// Receivers request files after committing the message to channel history.
		for (const link of links.values()) {
			if (link.today !== detail.today || !link.ready || !link.connection.open) continue;
			try {
				link.connection.send(detail);
				console.warn(`[History] Update sent: channel=[private], peer=${link.connection.peer}, type=${detail.type}, message=${detail.message?.id || ''}`);
			} catch (error) {
				console.warn(`[History] Update send failed: channel=[private], peer=${link.connection.peer}, error=${error.message}`);
			}
		}
	});
	function finishInvitation(request, error) {
		if (!request || request !== invitation) return;
		console.info(`[QR] Finished | channel=[private] | elapsedMs=${Date.now() - request.startedAt} | result=${error ? error.message || error : 'connected'}`);
		invitation = null;
		clearTimeout(request.timer);
		clearTimeout(request.retry);
		if (error) {
			const link = links.get(request.today + ':' + request.remoteId);
			if (link?.fromQr && !link.ready) {
				link.finish(error);
				closeConnection(link.connection);
			}
		}
		if (error) request.reject?.(error instanceof Error ? error : new Error(String(error)));
		else request.resolve?.();
		queueMicrotask(() => {
			if (!invitation && !retired && computerPeer.open) void reconnectGroupMembers();
		});
	}

	async function activateInvitation(request, link, records) {
		if (!request || request !== invitation || request.activating || !link.ready || !link.connection.open) return;
		const { today, remoteId } = request;
		if (today !== link.today || remoteId !== link.connection.peer) return;
		request.activating = true;
		console.info(`[QR] Confirming membership | channel=[private] | records=${records?.length ?? 'local'}`);
		try {
			if (records !== undefined) {
				if (!Array.isArray(records)) throw new Error('Invalid channel membership records.');
				const membership = records.filter(entry => entry.role === 'membership');
				const creation = membership.find(entry => entry.action === 'created');
				const record = link.invitedRecord;
				if (!record || creation?.id !== record.creationId || creation.peerId !== record.creatorId) {
					throw new Error('Channel identity could not be confirmed.');
				}
				const { messages } = await syncConversation(today, [...membership, ...link.invitedEvents]);
				if (!channelRecords.has(today)) {
					if (latestLicense(messages)?.id !== record.license.id) throw new Error('Channel license changed.');
					await rememberChannel(record);
				}
			}
			const { members } = await readChannelMembership(today);
			if (request !== invitation) return;
			if (!link.connection.open || links.get(today + ':' + remoteId) !== link) {
				throw new Error('Connection closed during channel activation.');
			}
			if (!members.has(peerId) || !members.has(remoteId)) {
				throw new Error('Channel membership could not be confirmed.');
			}
			console.info(`[QR] Membership confirmed | active=[private] | target=[private]`);
			await activateChatSession(today);
			if (request !== invitation) return;
			if (request.licenseKey) {
				await activateChannelLicense(today, request.licenseKey).catch(trigger_error);
				if (request !== invitation) return;
			}
			finishInvitation(request);
			console.info(`[Connect] Channel active: channel=[private], peer=${remoteId}`);
		} catch (error) {
			finishInvitation(request, error);
			closeConnection(link.connection);
			return;
		} finally {
			request.activating = false;
		}
		try {
			closeAllModalsAndResetButtons();
			const showConfirmation = () => {
				if (activeChatSessionId === today) {
					trigger_correct(`Connected to channel “${document.getElementById('conversation-title').innerHTML}”.`);
				}
			};
			if (document.hidden) document.addEventListener('visibilitychange', showConfirmation, { once: true });
			else showConfirmation();
			void reloadChatFromStorage().catch(error => trigger_error(error));
		} catch (error) {
			trigger_error(error);
		}
	}

	function connectInvitation() {
		if (!invitation || invitation.activating) return;
		console.info(`[QR] Connecting | target=[private] | hidden=${document.hidden} | retired=${retired} | online=${navigator.onLine} | signaling=${computerPeer.open} | disconnected=${computerPeer.disconnected}`);
		if (retired) return finishInvitation(invitation, new Error('Open the invitation in the active window.'));
		if (!navigator.onLine) return finishInvitation(invitation, new Error('This device is offline.'));
		if (!computerPeer.open) {
			if (computerPeer.disconnected || computerPeer.destroyed) schedulePeerRecovery();
			return;
		}
		const { today, remoteId } = invitation;
		const link = links.get(today + ':' + remoteId);
		if (link) {
			console.info(`[QR] Existing link | incoming=${link.incoming} | ready=${link.ready} | open=${link.connection.open}`);
			if (link.ready && link.connection.open) {
				void activateInvitation(invitation, link).then(() => {
					if (link.connection.open && activeChatSessionId === today) link.requestHistory();
				}).catch(error => trigger_error(error));
			}
		} else {
			connectMember(today, remoteId, true);
		}
	}

	let invitationAttempt = 0;
	async function readInvitation(url, resolve, reject) {
		const params = url.searchParams;
		const remoteId = params.get('pd');
		const token = params.get('tk');
		const today = params.get('today');
		if (!remoteId || !/^[a-zA-Z0-9_-]+$/.test(remoteId) || !isValidChatSessionId(today) || !token) {
			reject(new Error('Invalid channel invitation.'));
			return;
		}
		if (remoteId === peerId) {
			reject(new Error('This invitation is from this device.'));
			return;
		}
		const attempt = ++invitationAttempt;
		try {
			await getStoredChatSessionIds();
			if (!channelRecords.has(today) && await chatSessionExists(today)) {
				throw new Error('This ID belongs to another conversation on this device.');
			}
		} catch (error) {
			reject(error);
			return;
		}
		if (attempt !== invitationAttempt) {
			reject(new Error('Another invitation was opened.'));
			return;
		}
		finishInvitation(invitation, new Error('Another invitation was opened.'));
		const request = { remoteId, today, token, licenseKey: params.get('ls')?.trim(), resolve, reject, startedAt: Date.now() };
		console.info(`[QR] Invitation received | active=[private] | target=[private] | remote=${remoteId}`);
		invitation = request;
		if (reject) request.timer = setTimeout(() => {
			const active = links.get(today + ':' + remoteId);
			const reason = active ? active.iceFailure?.() || (!active.connection.open && request.lastFailure) : request.lastFailure;
			finishInvitation(request, reason || new Error('Connection timed out.'));
		}, 45000);
		connectInvitation();
	}
	window.addEventListener('camera-invitation', ({ detail }) => {
		detail.connection = new Promise((resolve, reject) => readInvitation(new URL(detail.url), resolve, error => {
			reject(error);
			if (!detail.manual && error.name === 'ICE') trigger_error(error);
		}).catch(reject));
	});
	if (initialChannelInvitation) {
		const failed = async error => {
			openingInvitation = false;
			trigger_error(error);
			await ensureActiveChatSession();
		};
		readInvitation(initialChannelInvitation, () => { openingInvitation = false; }, failed).catch(trigger_error);
	}
	const discoveringChannels = new Set();
	async function reconnectChannel(today) {
		if (invitation || !isValidChatSessionId(today) || discoveringChannels.has(today) || retired ||
			!navigator.onLine || !computerPeer.open || localStorage.getItem(ownerKey) !== tabId) return;
		discoveringChannels.add(today);
		try {
			const record = channelRecords.get(today);
			if (!record) return;
			if (!licenseBlocked(record)) await ensureChannelLicense(today);
			const { members, history } = await readChannelMembership(today);
			if (retired || !computerPeer.open || !members.has(peerId)) return;
			for (const member of members.keys()) {
				if (member !== peerId) void connectMember(today, member, false, members);
			}
			// Οι νέες συνδέσεις ζητούν τα αρχεία μετά τον συγχρονισμό. Οι ήδη ανοιχτές συνεχίζουν εδώ.
			if (!licenseBlocked(record) && [...links.values()].some(link => link.today === today && link.ready && link.connection.open)) {
				void requestHistoryFiles(today, history).catch(error => {
					console.error(`[Files] Request failed: channel=[private], error=${error.stack || error.message}`);
					trigger_error(error);
				});
			}
		} catch (error) {
			console.error(`[Peers] Discovery failed: channel=[private], error=${error.stack || error.message}`);
			trigger_error(error);
		} finally {
			discoveringChannels.delete(today);
		}
	}
	document.addEventListener('active-group-changed', event => {
		if (!openingInvitation) void reconnectChannel(event.detail);
	});

	async function reconnectGroupMembers() {
		if (invitation) return;
		console.warn(`[Peers] Discovery requested: retired=${retired}, owner=${localStorage.getItem(ownerKey) === tabId}, online=${navigator.onLine}, open=${computerPeer.open}, disconnected=${computerPeer.disconnected}, destroyed=${computerPeer.destroyed}`);
		if (retired || localStorage.getItem(ownerKey) !== tabId || !navigator.onLine) return;
		try {
			if (computerPeer.destroyed || computerPeer.disconnected) {
				schedulePeerRecovery();
				return;
			}
			if (!computerPeer.open) return;
			const active = activeChatSessionId;
			void reconnectChannel(active);
			for (const channel of await getStoredChatSessionIds()) {
				if (channel !== active) void reconnectChannel(channel);
			}
		} catch (error) {
			console.warn(`[Connect] Reconnection failed: ${error.message}`);
			trigger_error(error);
		}
	}

	// Μετά την επιστροφή, μία ενεργή σύνδεση δεν εγγυάται ότι απαντούν και τα υπόλοιπα μέλη.
	function recoverVisibleMembers(resuming = false) {
		if (document.hidden || retired || !navigator.onLine || localStorage.getItem(ownerKey) !== tabId) return;
		for (const link of links.values()) {
			if (!link.ready) continue;
			if (link.connection.open && !['failed', 'closed'].includes(link.connection.peerConnection?.iceConnectionState)) {
				try {
					link.probePresence();
					if (resuming && link.today === activeChatSessionId) {
						link.connection.send({ type: 'request-location', today: link.today });
					}
				} catch (error) {
					link.finish(error);
					closeConnection(link.connection);
					trigger_error(error);
				}
			} else {
				link.finish('Connection lost while the tab was in the background.');
				closeConnection(link.connection);
			}
		}
		if (computerPeer.disconnected || computerPeer.destroyed) schedulePeerRecovery();
		else if (computerPeer.open) reconnectGroupMembers();
	}
	let wasHidden = false;
	const network = navigator.connection;
	let networkType = network?.type;
	let offline = !navigator.onLine;
	function rebuildPeer(reason) {
		clearTimeout(networkTimer);
		networkTimer = undefined;
		networkType = network?.type;
		offline = !navigator.onLine;
		clearTimeout(retryTimer);
		retryTimer = undefined;
		retryDelay = 250;
		destroyPeer(reason);
		schedulePeerRecovery();
	}
	function rebuildIfNetworkChanged() {
		// Η αλλαγή ταχύτητας ή καθυστέρησης δεν σημαίνει αλλαγή δικτύου.
		const current = network?.type;
		if (current === 'none' || (!offline && (!current || current === 'unknown' || current === networkType))) return false;
		console.info(`[Peers] Network changed: previous=${networkType ?? 'unknown'}, current=${current ?? 'unknown'}, wasOffline=${offline}`);
		rebuildPeer('Network changed.');
		return true;
	}
	function networkChanged(event) {
		if (retired || localStorage.getItem(ownerKey) !== tabId) return;
		if (event.type === 'offline' || !navigator.onLine || network?.type === 'none') {
			offline = true;
			clearTimeout(networkTimer);
			networkTimer = undefined;
			return;
		}
		if (networkTimer !== undefined) return;
		networkTimer = setTimeout(() => {
			networkTimer = undefined;
			if (retired || suspended || !navigator.onLine || localStorage.getItem(ownerKey) !== tabId) return;
			rebuildIfNetworkChanged();
		}, 400);
	}
	network?.addEventListener('change', networkChanged);
	window.addEventListener('offline', networkChanged);
	window.addEventListener('online', networkChanged);
	document.addEventListener('freeze', () => {
		suspended = true;
		console.info(`[QR] Page frozen | pending=${Boolean(invitation)}`);
	});
	function resumeConnections() {
		console.info(`[QR] Resume | suspended=${suspended} | pending=${Boolean(invitation)} | retired=${retired}`);
		if (retired) return;
		if (localStorage.getItem(ownerKey) !== tabId) return releasePeer();
		if (suspended) {
			suspended = false;
			wasHidden = true;
		}
		if (!wasHidden || document.hidden) return;
		wasHidden = false;
		if (!navigator.onLine || rebuildIfNetworkChanged()) return;
		recoverVisibleMembers(true);
	}
	document.addEventListener('resume', resumeConnections);
	window.addEventListener('pageshow', event => { if (event.persisted) resumeConnections(); });
	document.addEventListener('visibilitychange', () => {
		console.info(`[QR] Visibility=${document.visibilityState} | pending=${Boolean(invitation)}`);
		if (document.hidden) {
			wasHidden = true;
			for (const link of links.values()) {
				clearTimeout(link.resumeTimer);
				link.resumeTimer = undefined;
			}
		} else resumeConnections();
	});

	async function readChannelMembership(today, joiningPeer) {
		const [stored, peers] = await Promise.all([
			getStorageData(getChatSessionJsonStorageKey(today)), getStorageData(`.skia/connected-peers-${channelFileId(today)}.json`)
		]);
		if (stored == null) return { members: new Map(), history: [] };
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored;
		if (joiningPeer && isChannelBlocked(history, joiningPeer)) return { members: new Map(), history };
		return { members: currentMembers(history, peers ?? [], peerId), history };
	}

	document.addEventListener('channel-membership-removed', ({ detail }) => {
		if (detail.peerId === peerId) {
			const title = detail.today;
			trigger_error(detail.action === 'blocked'
				? `You were blocked from “${title}”. New connections will be rejected.`
				: `You were removed from “${title}”.`);
		}
		for (const link of [...links.values(), ...replacementLinks.values()]) {
			if (link.today !== detail.today) continue;
			if (detail.peerId === peerId) {
				closeConnection(link.connection);
			} else if (detail.peerId === link.connection.peer && link.connection.open) {
				try {
					link.connection.send({ type: 'history-merge', today: detail.today, messages: detail.messages.map(withoutLegacyVehicle) });
				} catch (error) {
					trigger_error(error);
				}
			}
		}
	});

	async function connectMember(today, remoteId, fromQr = false, verifiedMembers = null) {
		if (!isValidChatSessionId(today)) return;
		const request = fromQr ? invitation : null;
		const key = today + ':' + remoteId;
		if (!fromQr) {
			if (invitation || retired || memberRetryTimers.has(key) || links.has(key)) return;
			const remaining = retryState(today, remoteId)?.next - Date.now();
			if (remaining > 0) return scheduleMemberRetry(today, remoteId, remaining);
		}
		console.warn(`[Peers] Connection requested: channel=[private], remote=${remoteId}, invitation=${fromQr}`);
		try {
			if (!fromQr) {
				const record = channelRecords.get(today);
				if (!record) return;
				if (!licenseBlocked(record)) await ensureChannelLicense(today);
				const members = verifiedMembers ?? (await readChannelMembership(today)).members;
				if (!members.has(peerId) || !members.has(remoteId)) {
					console.warn(`[Peers] Connection skipped: channel=[private], remote=${remoteId}, localMember=${members.has(peerId)}, remoteMember=${members.has(remoteId)}`);
					return;
				}
			}
			const record = channelRecords.get(today);
			const metadata = { today, creationId: record?.creationId };
			if (fromQr) {
				metadata.join = true;
				const profile = await readPersonalProfile(today);
				metadata.displayName = profile.displayName || peerId;
				if (!request || request !== invitation) return;
				metadata.tk = request.token;
			}
			if (!fromQr && (invitation || memberRetryTimers.has(key))) return;
			if (retired || !computerPeer.open || remoteId === peerId || links.has(key) || replacementLinks.has(key)) {
				console.warn(`[Peers] Connection skipped: remote=${remoteId}, open=${computerPeer.open}, self=${remoteId === peerId}, existing=${links.has(key)}, replacement=${replacementLinks.has(key)}`);
				return;
			}
			let connection;
			try {
				connection = computerPeer.connect(remoteId, { reliable: true, metadata });
			} catch (error) {
				if (!fromQr) recordMemberFailure(today, remoteId);
				throw error;
			}
			console.warn(`[Peers] Outgoing connection started: channel=[private], remote=${remoteId}`);
			bindConnection(connection, today, false, fromQr);
		} catch (error) {
			if (fromQr) finishInvitation(request, error);
			else {
				console.error(`[Connect] Connection failed: channel=[private], remote=${remoteId}, error=${error.stack || error.message}`);
				trigger_error(error);
			}
		}
	}

	function bindConnection(connection, today, incoming, fromQr = false) {
		const remoteId = connection.peer;
		console.warn(`[Peers] Binding connection: channel=[private], remote=${remoteId}, incoming=${incoming}`);
		const rtc = connection.peerConnection;
		const started = performance.now();
		const trace = `[ICE] id=${connection.connectionId} side=${incoming ? 'in' : 'out'}`;
		const turnErrors = new Set();
		const relayUrls = new Map();
		let transportConnected = false;
		let failedIce = false;
		function iceFailure() {
			if (transportConnected || !turnErrors.size || relayUrls.size) return;
			const error = new Error([...turnErrors].join(' • '));
			error.name = 'ICE';
			return error;
		}
		function describe(candidate) {
			if (!candidate) return '?';
			const address = candidate.address || candidate.ip || '';
			const family = !address ? 'hidden' : address.endsWith('.local') ? 'mDNS' : address.includes(':') ? 'IPv6' : 'IPv4';
			const endpoint = family === 'IPv6' ? `[${address}]` : address || 'hidden';
			let details = `${candidate.candidateType ?? candidate.type}/${candidate.protocol}/${family} ${endpoint}:${candidate.port ?? '?'}`;
			if (candidate.relatedAddress) details += ` related=${candidate.relatedAddress} port=${candidate.relatedPort ?? '?'}`;
			if (candidate.tcpType) details += ` tcp=${candidate.tcpType}`;
			if (candidate.relayProtocol) details += ` relay=${candidate.relayProtocol}`;
			if (candidate.networkType) details += ` network=${candidate.networkType}`;
			return details;
		}
		async function logRoutes(stage) {
			const elapsed = Math.round(performance.now() - started);
			const state = `signal=${rtc.signalingState} ice=${rtc.iceConnectionState} connection=${rtc.connectionState}`;
			try {
				const report = await rtc.getStats();
				const stats = [...report.values()];
				const selected = stats.find(item => item.type === 'transport' && item.selectedCandidatePairId)?.selectedCandidatePairId;
				if ((stage === 'open' || stage === 'route-change') && connection.open) {
					const pair = report.get(selected) || stats.find(item => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded');
					if (pair) {
						const localRoute = report.get(pair.localCandidateId);
						const remoteRoute = report.get(pair.remoteCandidateId);
						if (localRoute?.candidateType === 'relay') {
							link.turnRoute = localRoute.url || relayUrls.get(localRoute.port) || 'TURN (server unavailable in browser stats)';
						} else if (remoteRoute?.candidateType === 'relay') {
							link.turnRoute = 'TURN on the other device';
						} else if (localRoute && remoteRoute) link.turnRoute = 'Direct';
						updateTurnStatus();
					} else {
						link.turnRoute = 'Route unavailable in browser stats';
						updateTurnStatus();
					}
				}
				const local = stats.filter(item => item.type === 'local-candidate').map(describe);
				const remote = stats.filter(item => item.type === 'remote-candidate').map(describe);
				const pairs = stats.filter(item => item.type === 'candidate-pair').map(pair =>
					`${pair.id === selected ? 'selected ' : ''}${describe(report.get(pair.localCandidateId))} → ${describe(report.get(pair.remoteCandidateId))} ${pair.state} nominated=${pair.nominated ?? '?'} sent=${pair.requestsSent ?? '?'} replies=${pair.responsesReceived ?? '?'} incoming=${pair.requestsReceived ?? '?'} responsesSent=${pair.responsesSent ?? '?'} rttMs=${pair.currentRoundTripTime == null ? '?' : Math.round(pair.currentRoundTripTime * 1000)} bytesSent=${pair.bytesSent ?? '?'} bytesReceived=${pair.bytesReceived ?? '?'}`);
				console.info(`${trace} stage=${stage} ms=${elapsed} ${state} local=[${local}] remote=[${remote}] pairs=${pairs.length} ${pairs.join(' | ')}`);
			} catch (error) {
				console.warn(`${trace} stage=${stage} ${state} getStats: ${error.name} ${error.code ?? ''} ${error.message}`);
			}
		}
		if (rtc) {
			rtc.addEventListener('icecandidateerror', event => {
				if (/^turns?:/i.test(event.url)) {
					turnErrors.add(`${event.url} (${event.errorCode}) ${event.errorText}`);
				}
				console.warn(`${trace} ICE error: remote=${remoteId}, local=${event.address || 'hidden'}, port=${event.port ?? '?'}, server=${event.url}, code=${event.errorCode}, message=${event.errorText}`);
			});
			rtc.addEventListener('icecandidate', ({ candidate }) => {
				if (!candidate?.candidate) return;
				if (candidate.type === 'relay') relayUrls.set(candidate.port, candidate.url);
				console.info(`${trace} local candidate=${describe(candidate)} priority=${candidate.priority}`);
			});
			console.warn(`[Peers] WebRTC initial state: remote=${remoteId}, signaling=${rtc.signalingState}, ice=${rtc.iceConnectionState}, gathering=${rtc.iceGatheringState}, connection=${rtc.connectionState}`);
			for (const event of ['signalingstatechange', 'iceconnectionstatechange', 'icegatheringstatechange', 'connectionstatechange']) {
				rtc.addEventListener(event, () => {
					if (['connected', 'completed'].includes(rtc.iceConnectionState)) transportConnected = true;
					if (rtc.iceConnectionState === 'failed' || rtc.connectionState === 'failed') failedIce = true;
					console.warn(`[Peers] WebRTC ${event}: remote=${remoteId}, signaling=${rtc.signalingState}, ice=${rtc.iceConnectionState}, gathering=${rtc.iceGatheringState}, connection=${rtc.connectionState}`);
				});
			}
		}
		connection.on('open', () => console.warn(`[Peers] Data connection open: channel=[private], remote=${remoteId}`));
		connection.on('close', () => console.warn(`[Peers] Data connection closed: channel=[private], remote=${remoteId}`));
		connection.on('error', error => console.warn(`[Peers] Data connection error: channel=[private], remote=${remoteId}, type=${error.type}, message=${error.message}`));
		if (!isValidChatSessionId(today) || !/^[a-zA-Z0-9_-]+$/.test(remoteId) || remoteId === peerId) {
			closeConnection(connection);
			return;
		}
		const key = today + ':' + remoteId;
		const previous = links.get(key);
		const replacing = incoming && previous?.ready;
		if (replacementLinks.has(key)) {
			closeConnection(connection);
			return;
		}
		if (previous && !replacing) {
			// If both peers dial at once, keep the channel opened by the smaller ID.
			if (previous.ready || previous.incoming === incoming || incoming !== (remoteId < peerId)) {
				closeConnection(connection);
				return;
			}
			fromQr ||= previous.fromQr;
		}
		const link = { connection, today, incoming, fromQr, ready: false, iceFailure };
		function presenceDetails() {
			const name = link.profile?.displayName || link.displayName || connection.peer;
			return `channel=${today} | local=${peerId} | remote=${name} | remoteId=${connection.peer}`;
		}
		let presenceTimer;
		function iceStateChanged() {
			link.awaitingIceResponse = rtc?.iceConnectionState === 'disconnected';
			refreshChannelMembers();
		}
		// Μετά το ξεπάγωμα, το WebRTC μπορεί να δείχνει ακόμη ανοιχτό. Περιμένουμε απάντηση πριν αντικαταστήσουμε τη σύνδεση.
		link.probePresence = () => {
			if (!presenceTimer || link.resumeTimer !== undefined) return;
			link.resumeTimer = setTimeout(() => {
				link.resumeTimer = undefined;
				if (document.hidden || links.get(key) !== link || retired) return;
				finish('No response to the presence check.');
				closeConnection(connection);
			}, 10000);
			link.pingSentAt = performance.now();
			connection.send({ type: 'presence-ping', today, pingId: ++link.pingId });
		};
		link.pingId = 0;
		function checkPresence() {
			if (!connection.open || !link.ready) return;
			const silent = Date.now() - link.lastResponse >= 10000;
			if (silent && !link.unresponsive) {
				link.unresponsive = true;
				refreshChannelMembers();
			}
			// Αποκατάσταση παρουσίας: μία τελική δοκιμή για το συγκεκριμένο μέλος.
			// Κάθε μήνυμά του ακυρώνει τη δοκιμή. Οι υπόλοιπες συνδέσεις συνεχίζουν κανονικά.
			if (silent && !document.hidden) {
				link.probePresence();
				return;
			}
			const pingId = (link.pingId || 0) + 1;
			link.pingId = pingId;
			link.pingSentAt = performance.now();
			connection.send({ type: 'presence-ping', today, pingId });
			console.info(`[RTC] Ping sent | ${new Date().toISOString()} | ${presenceDetails()} | ping=${pingId}`);
		}
		const handshakeLinks = replacing ? replacementLinks : links;
		handshakeLinks.set(key, link);
		refreshChannelMembers();
		if (previous && !replacing) closeConnection(previous.connection);
		const routeTimers = rtc && connection.metadata?.join
			? [1500, 6000, 15000].map(delay => setTimeout(() => logRoutes('pending'), delay)) : [];

		function releaseFailedAttempt() {
			if (link.ready || handshakeLinks.get(key) !== link || rtc.connectionState !== 'failed') return;
			finish(`WebRTC connection failed: remote=${remoteId}, ice=${rtc.iceConnectionState}`, true);
			closeConnection(connection);
		}
		let finished = false;
		const routeChanged = () => { if (!finished && connection.open) void logRoutes('route-change'); };
		function finish(reason, retryInvitation = false) {
			if (finished) return;
			finished = true;
			acceptLicense?.(null);
			rtc?.sctp?.transport?.iceTransport?.removeEventListener('selectedcandidatepairchange', routeChanged);
			routeTimers.forEach(clearTimeout);
			if (rtc && !link.ready && handshakeLinks.get(key) === link) void logRoutes('finished');
			rtc?.removeEventListener('connectionstatechange', releaseFailedAttempt);
			console.warn(`[Peers] Connection finished: channel=[private], remote=${remoteId}, ready=${link.ready}, open=${connection.open}, reason=${reason?.message || reason || 'none'}, ice=${connection.peerConnection?.iceConnectionState}`);
			clearInterval(presenceTimer);
			clearTimeout(link.resumeTimer);
			clearTimeout(historyUpdateTimer);
			rtc?.removeEventListener('iceconnectionstatechange', iceStateChanged);
			awaitingLocationReceipt.delete(link);
			clearTimeout(timer);
			if (replacementLinks.get(key) === link) {
				replacementLinks.delete(key);
				refreshChannelMembers();
			}
			link.outgoingVoice?.close();
			link.endIncomingVoice?.();
			if (links.get(key) !== link) return;
			links.delete(key);
			updateTurnStatus();
			refreshChannelMembers();
			const networkError = (failedIce || retryInvitation) && reason?.type !== 'peer-unavailable' && iceFailure();
			if (invitation?.today === today && invitation.remoteId === remoteId) {
				const request = invitation;
				request.lastFailure = networkError || reason;
				if (retryInvitation && !retired) {
					// Αποκατάσταση QR: διατηρούμε την ίδια πρόσκληση μέχρι την αρχική προθεσμία της.
					// Η απόρριψη του token και η αντικατάσταση της πρόσκλησης ακυρώνουν την επανάληψη.
					clearTimeout(request.retry);
					request.retry = setTimeout(() => {
						if (invitation === request) connectInvitation();
					}, 3000);
				} else {
					finishInvitation(request, networkError || reason);
				}
			} else if (networkError && !retired) {
				trigger_error(networkError);
			}
			if (retired) return;
			if (link.ready) scheduleMemberRetry(today, remoteId, 0);
			else if (!incoming && !fromQr && navigator.onLine && computerPeer.open) recordMemberFailure(today, remoteId);
		}
		const timer = setTimeout(() => {
			finish(`Connection to peer ${remoteId} timed out after 20 seconds.`, true);
			closeConnection(connection);
		}, 20000);
		link.finish = finish;
		connectionCleanup.set(connection, () => finish(`Closing connection to ${remoteId}.`));
		rtc?.addEventListener('connectionstatechange', releaseFailedAttempt);
		connection.once('close', () => finish(`Peer ${remoteId} closed the connection.`,
			['disconnected', 'failed'].includes(rtc?.iceConnectionState)));
		connection.once('error', error => {
			finish(error, ['network', 'webrtc', 'peer-unavailable'].includes(error.type));
			closeConnection(connection);
		});
		connection.once('open', refreshChannelMembers);
		if (rtc) connection.once('open', () => {
			transportConnected = true;
			rtc.sctp?.transport?.iceTransport?.addEventListener('selectedcandidatepairchange', routeChanged);
			link.turnRoute = 'Checking route…';
			updateTurnStatus();
			routeTimers.forEach(clearTimeout);
			void logRoutes('open');
		});

		let groupAccepted = false;
		let verifyingOffer = false;
		let acceptLicense;
		let acceptedQrInvitation = false;
		let invitationRecords;
		if (incoming) {
			connection.once('open', async () => {
				try {
					const record = channelRecords.get(today);
					if (!record || (connection.metadata.creationId && connection.metadata.creationId !== record.creationId)) {
						throw new Error('Unknown channel or conflicting channel ID.');
					}
					const joiningByToken = connection.metadata.join === true;
					if (!joiningByToken && connection.metadata.creationId !== record.creationId) throw new Error('Unknown channel.');
					if (joiningByToken) await ensureChannelLicense(today);
					const { members, history } = await readChannelMembership(today, remoteId);
					if (!members.has(peerId) || (!members.has(remoteId) && connection.metadata?.join !== true)) {
						closeConnection(connection);
						return;
					}
					if (handshakeLinks.get(key) === link && connection.open) {
						const joining = !members.has(remoteId);
						if (joiningByToken) {
							const valid = await channelInvitations(today, records => records.some(item =>
								item.status === 'active' && item.token === connection.metadata.tk));
							if (!valid) {
								connection.send({ type: 'invitation-invalid', today });
								return;
							}
						}
						const { creationId, creatorId, createdAt } = record;
						const reply = new Promise(resolve => { acceptLicense = resolve; });
						connection.send({ type: 'channel-offer', today, creationId, creatorId, createdAt, events: licenseEvents(history) });
						const confirmation = await reply;
						if (!confirmation || !connection.open || handshakeLinks.get(key) !== link) return;
						if (confirmation.creationId !== creationId) throw new Error('Channel identity mismatch.');
						if (!joiningByToken) {
							const { added } = await syncConversation(today, licenseEvents(confirmation.events));
							if (added.length) document.dispatchEvent(new CustomEvent('send-group-message',
								{ detail: { type: 'history-merge', today, messages: added } }));
						}
						await ensureChannelLicense(today);
						const latest = await readChannelMembership(today, remoteId);
						if (!latest.members.has(peerId) || (!joining && !latest.members.has(remoteId))) throw new Error('Channel access blocked.');
						if (connection.metadata?.join === true) {
							invitationRecords = latest.history.filter(entry => entry.role === 'membership').map(withoutLegacyVehicle);
						}
						if (joining) {
							const joined = await makeMembershipEvent('joined', today);
							joined.peerId = remoteId;
							joined.displayName = connection.metadata.displayName || remoteId;
							joined.actorName = (await readPersonalProfile(today)).displayName || peerId;
							const accepted = await channelInvitations(today, async (records, storageKey) => {
								const active = records.find(record => record.status === 'active' && record.token === connection.metadata.tk);
								if (!active) return false;
								if (handshakeLinks.get(key) !== link || !connection.open) return false;
								joined.invitationId = active.id;
								await syncConversation(today, [joined], history => {
									if (!history.length || isChannelBlocked(history, remoteId) || isChannelBlocked(history, peerId)) throw new Error('Channel access blocked.');
									return [joined];
								});
								Object.assign(active, { status: 'used', usedAt: joined.sentAt, usedBy: remoteId });
								await setStorageData(storageKey, records);
								return true;
							});
							if (!accepted) {
								if (connection.open) connection.send({ type: 'invitation-invalid', today });
								return;
							}
							acceptedQrInvitation = true;
							invitationRecords.push(joined);
							if (inviteSessionId === today) updateConnectQr().catch(error => trigger_error(error));
							const packet = { type: 'history-merge', today, messages: [joined] };
							document.dispatchEvent(new CustomEvent('send-group-message', { detail: packet }));
							if (today === activeChatSessionId) void reloadChatFromStorage().catch(error => trigger_error(error));
						}
						if (handshakeLinks.get(key) !== link || !connection.open) return;
						groupAccepted = true;
						if (connection.metadata?.join) console.info(`[QR] Host accepted | channel=[private] | newMember=${joining}`);
						connection.send({ type: 'connected', today, joined: joining });
					}
				} catch (error) {
					closeConnection(connection);
					console.error(`[Connect] Group lookup failed: ${error.message}`);
				}
			});
		}
		let pendingHistoryRequest = false;
		let waitForChannelActivation = incoming && connection.metadata?.join === true;
		let pendingHistoryReplies = 0;
		let historyUpdateTimer;
		link.requestHistory = () => {
			clearTimeout(historyUpdateTimer);
			historyUpdateTimer = undefined;
			connection.send({ type: 'request-history', today });
			pendingHistoryReplies++;
			console.warn(`[History] Requested: channel=[private], peer=${remoteId}, pending=${pendingHistoryReplies}`);
		};
		function requestUpdatedHistory() {
			if (!connection.open || links.get(key) !== link) return;
			try { link.requestHistory(); }
			catch (error) { trigger_error(error); }
		}
		async function sendHistory() {
			const stored = await getStorageData(getChatSessionJsonStorageKey(today));
			const messages = typeof stored === 'string' ? JSON.parse(stored) : stored ?? [];
			const displayName = (await readPersonalProfile(today)).displayName || peerId;
			if (connection.open) {
				const shared = messages.filter(entry => entry.role !== 'profile').map(withoutLegacyVehicle);
				connection.send({ type: 'group-history', today, messages: shared, displayName });
				console.warn(`[History] Snapshot sent: channel=[private], peer=${remoteId}, messages=${shared.length}`);
			}
		}
		async function sendChannelSnapshot() {
			publishLocation([link]).catch(error => console.warn(`[History] Location update failed: channel=[private], peer=${remoteId}, error=${error.message}`));
			return sendHistory();
		}
		connection.on('data', async message => {
			const current = link.ready ? links : handshakeLinks;
			if (current.get(key) !== link || message?.today !== today) return;
			if (!groupAccepted) {
				if (incoming) {
					if (message.type === 'license-accepted' && acceptLicense) {
						acceptLicense(message);
						acceptLicense = null;
					}
					return;
				}
				if (message.type === 'invitation-invalid') {
					finish('This invitation is no longer valid. Ask for a new invitation.');
					closeConnection(connection);
					return;
				}
				if (message.type !== 'channel-offer' || verifyingOffer) return;
				verifyingOffer = true;
				try {
					let events = [];
					if (connection.metadata.join) {
						if (invitation?.today !== today || invitation.remoteId !== remoteId) throw new Error('Invitation cancelled.');
						link.invitedRecord = await verifyInvitationLicense(message);
						link.invitedEvents = message.events;
					} else {
						const record = channelRecords.get(today);
						if (!record || record.creationId !== message.creationId || record.creatorId !== message.creatorId) {
							throw new Error('Channel identity mismatch.');
						}
						const { members } = await readChannelMembership(today, remoteId);
						if (!members.has(peerId) || !members.has(remoteId)) throw new Error('Channel access blocked.');
						const merged = await syncConversation(today, licenseEvents(message.events));
						if (merged.added.length) document.dispatchEvent(new CustomEvent('send-group-message',
							{ detail: { type: 'history-merge', today, messages: merged.added } }));
						events = licenseEvents(merged.messages);
						await ensureChannelLicense(today);
					}
					if (finished || !connection.open || current.get(key) !== link) return;
					groupAccepted = true;
					connection.send({ type: 'license-accepted', today, creationId: message.creationId, events });
				} catch (error) {
					if (!fromQr && error.message !== DEMO_EXPIRED_MESSAGE && error.message !== CHANNEL_LICENSE_REQUIRED_MESSAGE) trigger_error(error);
					finish(error);
					closeConnection(connection);
				}
				return;
			}
			if (link.ready && licenseBlocked(channelRecords.get(today) ?? link.invitedRecord)) {
				closeConnection(connection);
				return;
			}
			if (presenceBeep.checked && voiceOutput.state === 'running') {
				const start = voiceOutput.currentTime;
				const tone = voiceOutput.createOscillator();
				const volume = voiceOutput.createGain();
				tone.frequency.value = 660;
				volume.gain.setValueAtTime(0, start);
				volume.gain.linearRampToValueAtTime(1, start + 0.01);
				volume.gain.setValueAtTime(1, start + 0.10);
				volume.gain.linearRampToValueAtTime(0, start + 0.12);
				tone.connect(volume);
				volume.connect(channelOutput);
				tone.onended = () => {
					tone.disconnect();
					volume.disconnect();
				};
				tone.start(start);
				tone.stop(start + 0.12);
			}
			if (link.ready) {
				// Κάθε έγκυρο μήνυμα, ακόμη και μια αλλαγή ονόματος, επιβεβαιώνει παρουσία για τον χάρτη και το μενού.
				clearTimeout(link.resumeTimer);
				link.resumeTimer = undefined;
				link.lastResponse = Date.now();
				// Ένα μήνυμα στην ενεργή σύνδεση επιβεβαιώνει παρουσία ακόμη κι αν το ICE καθυστερεί μετά το ξεπάγωμα.
				if (link.unresponsive || link.awaitingIceResponse) {
					link.unresponsive = false;
					link.awaitingIceResponse = false;
					refreshChannelMembers();
				}
				if (message.type === 'profile-name' && typeof message.displayName === 'string') {
					link.displayName = message.displayName.trim();
					localStorage.setItem('astra-peer-name-' + channelFileId(today) + ':' + remoteId, link.displayName);
					refreshChannelMembers();
					document.dispatchEvent(new CustomEvent('channel-locations-updated', { detail: today }));
					return;
				}
				if (message.type === 'history-updated') {
					// A snapshot in transit may predate the change. Coalesce notices into one follow-up.
					if (!pendingHistoryReplies) requestUpdatedHistory();
					else historyUpdateTimer ??= setTimeout(requestUpdatedHistory, 30000);
					return;
				}
				if (message.type === 'presence-ping') {
					const details = `${presenceDetails()} | ping=${message.pingId ?? 'legacy'}`;
					console.info(`[RTC] Ping received | ${new Date().toISOString()} | ${details}`);
					if (connection.open) {
						connection.send({ type: 'presence-pong', today, pingId: message.pingId });
						console.info(`[RTC] Pong sent | ${new Date().toISOString()} | ${details}`);
					}
					return;
				}
				if (message.type === 'presence-pong') {
					const now = performance.now();
					const pongGap = link.previousPong === undefined ? 'first' : `+${((now - link.previousPong) / 1000).toFixed(3)}s`;
					link.previousPong = now;
					const details = `${presenceDetails()} | ping=${message.pingId ?? 'legacy'}`;
					const rtt = message.pingId != null && message.pingId === link.pingId ? `${(now - link.pingSentAt).toFixed(1)}ms` : 'unavailable';
					console.info(`[RTC] Pong received | ${new Date().toISOString()} | gap=${pongGap} | ${details} | RTT=${rtt}`);
					return;
				}
			}
			if (link.ready && message.type === 'voice-stop') {
				link.lastVoiceStop = message.voiceId;
				if (link.incomingVoiceId === message.voiceId) link.endIncomingVoice?.();
				return;
			}
			if (link.ready && ['request-channel-file', 'channel-file', 'cancel-channel-file'].includes(message.type)) {
				try { await handleChannelFile(link, message); }
				catch (error) { console.warn(`[Files] Transfer failed: ${error.message}`); }
				return;
			}
			if (link.ready && message.type === 'request-location') {
				await publishLocation([link]);
				return;
			}
			if (link.ready && message.type === 'location-received') {
				if (message.updateId === locationUpdateId && awaitingLocationReceipt.delete(link) && !awaitingLocationReceipt.size) {
					trigger_correct('Connected members have been notified.');
				}
				return;
			}
			if (link.ready && message.type === 'live-location') {
				const position = message.position;
				if (position !== null && (!Number.isFinite(position?.latitude) || Math.abs(position.latitude) > 90 ||
					!Number.isFinite(position.longitude) || Math.abs(position.longitude) > 180)) return;
				const previous = link.profile;
				link.livePosition = position;
				document.dispatchEvent(new CustomEvent('channel-locations-updated', { detail: today }));
				if (position) {
					link.profile = { displayName: message.displayName };
					if (Number.isFinite(Date.parse(position.timestamp))) {
						await syncConversation(today, [locationMeasurement(remoteId, position)]);
					}
				}
				if (typeof message.updateId === 'string' && connection.open) {
					connection.send({ type: 'location-received', today, updateId: message.updateId });
				}
				if (today === activeChatSessionId && previous?.displayName !== link.profile?.displayName) refreshChannelMembers();
				return;
			}
			if (link.ready && message.type === 'new-group-message') {
				const posted = message.message;
				if (!posted?.id || posted.peerId !== remoteId || posted.role !== 'user') return;
				try {
					if (message.liveFiles === true || message.livePhotos === true) {
						for (const [path, file] of historyFiles(today, [posted])) {
							if (message.liveFiles !== true && file.kind !== 'image') continue;
							if (fileRequests.has(path)) continue;
							const request = { id: 'live:' + path, size: file.size, live: true,
								asked: new Set([connection]), incoming: new Map() };
							fileRequests.set(path, request);
							scheduleFileTimeout(today, path, request);
						}
					}
					await deliverGroupMessage(message, 'peer');
					await requestHistoryFiles(today, [posted], undefined, link);
				} catch (error) {
					console.warn(`[History] Message receive failed: channel=[private], peer=${remoteId}, message=${posted.id}, error=${error.stack || error.message}`);
				}
				return;
			}
			if (message.type === 'request-history') {
				if (link.ready) {
					try {
						if (waitForChannelActivation) {
							waitForChannelActivation = false;
							link.requestHistory();
						}
						await sendChannelSnapshot();
					}
					catch (error) { console.warn(`[History] Snapshot send failed: channel=[private], peer=${remoteId}, error=${error.stack || error.message}`); }
				} else {
					pendingHistoryRequest = true;
				}
				return;
			}
			if (link.ready && (message.type === 'group-history' || message.type === 'history-merge')) {
				const snapshot = message.type === 'group-history';
				if (snapshot && !pendingHistoryReplies) {
					console.warn(`[History] Unrequested snapshot ignored: channel=[private], peer=${remoteId}`);
					return;
				}
				if (snapshot) {
					pendingHistoryReplies--;
					if (historyUpdateTimer !== undefined) requestUpdatedHistory();
				}
				try {
					const { messages, added } = await syncConversation(today, message.messages);
					console.warn(`[History] Merged: channel=[private], peer=${remoteId}, type=${message.type}, received=${message.messages.length}, added=${added.length}, total=${messages.length}`);
					void requestHistoryFiles(today, messages).catch(error => {
						console.error(`[Files] Request failed: channel=[private], error=${error.stack || error.message}`);
						trigger_error(error);
					});
					if (added.length) {
						for (const other of links.values()) {
							if (other === link || other.today !== today || !other.ready || !other.connection.open) continue;
							try {
								other.connection.send({ type: 'history-merge', today, messages: added });
							} catch { /* Continue with the remaining peers. */ }
						}
					}
					if (isChannelBlocked(messages, peerId)) {
						for (const connected of links.values()) {
							if (connected.today === today) closeConnection(connected.connection);
						}
					}
					if (isChannelBlocked(messages, peerId) || isChannelBlocked(messages, remoteId)) return;
					for (const entry of added) queueTranscription(today, entry, peerId);
					if (snapshot && !incoming && link.connection.open) {
						const { members } = await readChannelMembership(today);
						if (members.has(peerId)) {
							for (const member of members.keys()) {
								if (member !== peerId) void connectMember(today, member, false, members);
							}
						}
					}
					if (activeChatSessionId === today) await reloadChatFromStorage();
				} catch (error) {
					console.warn(`[History] Merge failed: channel=[private], peer=${remoteId}, type=${message.type}, error=${error.stack || error.message}`);
					trigger_error(error);
				}
				return;
			}
			if (link.ready) return;
			try {
				if (!incoming && message.type === 'connected') {
					if (link.fromQr) console.info(`[QR] Host confirmed | channel=[private]`);
					const peers = await saveConnectedPeers(today, remoteId);
					const { displayName } = await readPersonalProfile(today);
					if (connection.open) connection.send({ type: 'request-group-peers', today, peers, displayName, presenceChecks: true });
					return;
				}
				if (message.type !== (incoming ? 'request-group-peers' : 'group-peers')) return;
				if (licenseBlocked(link.invitedRecord ?? channelRecords.get(today))) throw new Error(DEMO_EXPIRED_MESSAGE);
				if (connection.metadata?.join || link.fromQr) console.info(`[QR] Received ${message.type} | channel=[private]`);
				const peers = await saveConnectedPeers(today, remoteId, message.peers);
				if (handshakeLinks.get(key) !== link || !connection.open || link.ready) return;
				link.ready = true;
				rtc?.removeEventListener('connectionstatechange', releaseFailedAttempt);
				clearTimeout(memberRetryTimers.get(key));
				memberRetryTimers.delete(key);
				saveRetryState(today, remoteId, null);
				link.displayName = message.displayName;
				if (typeof message.displayName === 'string') localStorage.setItem('astra-peer-name-' + channelFileId(today) + ':' + remoteId, message.displayName.trim());
				link.lastResponse = Date.now();
				rtc?.addEventListener('iceconnectionstatechange', iceStateChanged);
				if (message.presenceChecks === true) presenceTimer = setInterval(checkPresence, 2500);
				console.info(`[RTC presence] channel=[private] | peer=${connection.peer} | pingEnabled=${message.presenceChecks === true}`);
				if (replacing) {
					replacementLinks.delete(key);
					links.set(key, link);
					closeConnection(previous.connection);
					updateTurnStatus();
				}
				refreshChannelMembers();
				sendVoice(link);
				clearTimeout(timer);
				if (incoming) {
					const { displayName } = await readPersonalProfile(today);
					if (connection.open) connection.send({ type: 'group-peers', today, peers, displayName, presenceChecks: true, invitationRecords });
					if (acceptedQrInvitation) {
						if (inviteSessionId === today && isPanelOpen(document.getElementById('connect-panel'))) {
							closeAllModalsAndResetButtons();
							document.getElementById('connect-button').focus({ preventScroll: true });
						}
						trigger_correct(`User ${remoteId} connected to the channel.`);
					}
				}
				if (invitation?.today === today && invitation.remoteId === remoteId) {
					if (!incoming && connection.metadata?.join === true && !Array.isArray(message.invitationRecords)) {
						throw new Error('Missing channel membership records.');
					}
					await activateInvitation(invitation, link, incoming ? undefined : message.invitationRecords);
					if (!connection.open) return;
				}
				if (locationSharingEnabled) {
					publishLocation([link]).catch(error => trigger_error(error));
				}
				connection.send({ type: 'request-location', today });
				try {
					if (!waitForChannelActivation || pendingHistoryRequest) {
						waitForChannelActivation = false;
						link.requestHistory();
					}
					if (pendingHistoryRequest) await sendChannelSnapshot();
				} catch (error) {
					console.warn(`[History] Exchange failed: channel=[private], peer=${remoteId}, error=${error.stack || error.message}`);
				}
			} catch (error) {
				finish(error);
				closeConnection(connection);
				console.error(`[Connect] Peer list exchange failed: ${error.message}`);
			}
		});
	}

	function receiveConnection(connection) {
		if (retired) return closeConnection(connection);
		const today = connection.metadata?.today;
		if (!connection.metadata?.departure) return bindConnection(connection, today, true);
		const record = channelRecords.get(today);
		if (!record || record.creationId !== connection.metadata.creationId) return closeConnection(connection);
		let timeout = setTimeout(() => {
			console.warn(`[Peers] Incoming departure timed out: remote=${connection.peer}`);
			closeConnection(connection);
		}, 10000);
		connection.once('close', () => clearTimeout(timeout));
		connectionCleanup.set(connection, () => clearTimeout(timeout));
		connection.once('error', error => {
			clearTimeout(timeout);
			console.error(`[Peers] Incoming departure failed: remote=${connection.peer} code=${error.code ?? error.type ?? ''} ${error.message}`);
			closeConnection(connection);
		});
		connection.once('data', async entry => {
			clearTimeout(timeout);
			if (entry?.role !== 'membership' || !['removed', 'left'].includes(entry.action) || entry.peerId !== connection.peer ||
				entry.actorPeerId !== connection.peer || typeof entry.id !== 'string') return closeConnection(connection);
			try {
				if (await chatSessionExists(today)) {
					const { added } = await syncConversation(today, [entry]);
					if (added.length) {
						for (const member of links.values()) {
							if (member.today === today && member.ready && member.connection.open && member.connection.peer !== connection.peer) {
								member.connection.send({ type: 'history-merge', today, messages: added });
							}
						}
						if (activeChatSessionId === today) await reloadChatFromStorage();
					}
				}
				if (connection.open) {
					connection.send(entry.id);
					timeout = setTimeout(() => closeConnection(connection), 10000);
				}
			} catch (error) {
				console.warn(`[Connect] Could not receive departure: ${error.message}`);
				closeConnection(connection);
			}
		});
	}
	function peerOpened() {
		console.warn(`[Peers] Signaling open: peer=${computerPeer.id}, owner=${localStorage.getItem(ownerKey) === tabId}`);
		if (localStorage.getItem(ownerKey) !== tabId) return releasePeer();
		clearTimeout(retryTimer);
		retryTimer = undefined;
		retryDelay = 250;
		idConflicts = 0;
		localPeerConnecting = false;
		refreshChannelMembers();
		sendPendingDepartures();
		computerStatus.textContent = '';
		updateConnectQr().catch(trigger_error);
		setStorageData('.skia/host-peer-id.txt', computerPeer.id).catch(error => trigger_error(error));
		connectInvitation();
		if (document.hidden) reconnectGroupMembers();
		else recoverVisibleMembers();
	}
	function schedulePeerRecovery() {
		console.warn(`[Peers] Recovery requested: retired=${retired}, timerPending=${retryTimer !== undefined}, online=${navigator.onLine}, owner=${localStorage.getItem(ownerKey) === tabId}, delayMs=${retryDelay}`);
		if (retired || suspended || retryTimer !== undefined || !navigator.onLine || localStorage.getItem(ownerKey) !== tabId) return;
		localPeerConnecting = true;
		refreshChannelMembers();
		retryTimer = setTimeout(() => {
			retryTimer = undefined;
			if (retired || !navigator.onLine || localStorage.getItem(ownerKey) !== tabId) return;
			if (computerPeer.destroyed) {
				computerPeer = new Peer(peerId, options);
				listenToPeer();
			} else if (computerPeer.disconnected) {
				computerPeer.reconnect();
			}
		}, retryDelay);
		retryDelay = Math.min(retryDelay * 2, 10000);
	}
	function peerError(error) {
		console.warn(`[Peers] Signaling error: type=${error.type}, message=${error.message}, open=${computerPeer.open}, disconnected=${computerPeer.disconnected}, destroyed=${computerPeer.destroyed}`);
		if (retired || localStorage.getItem(ownerKey) !== tabId) return releasePeer();
		if (['unavailable-id', 'network', 'socket-error', 'socket-closed', 'disconnected', 'server-error'].includes(error.type)) {
			if (error.type === 'unavailable-id' && ++idConflicts <= 10) retryDelay = Math.min(retryDelay, 1000);
			computerStatus.textContent = 'Reconnecting to the channel…';
			schedulePeerRecovery();
			return;
		}
		if (error.type === 'peer-unavailable') {
			for (const link of [...links.values(), ...replacementLinks.values()]) {
				if (!link.incoming && !link.ready && error.message.endsWith(' ' + link.connection.peer)) {
					link.finish(error, true);
					closeConnection(link.connection);
				}
			}
			return;
		}
		localPeerConnecting = false;
		refreshChannelMembers();
		computerStatus.textContent = error.message;
		trigger_error(error);
		console.error(`[Welcome] Peer error: ${error.type}: ${error.message}`);
	}
	function listenToPeer() {
		computerPeer.on('call', receiveCall);
		computerPeer.on('connection', receiveConnection);
		computerPeer.on('open', peerOpened);
		computerPeer.on('error', peerError);
		computerPeer.on('disconnected', () => {
			console.warn(`[Peers] Signaling disconnected: peer=${peerId}, online=${navigator.onLine}, retired=${retired}`);
			refreshChannelMembers();
			if (retired) computerStatus.textContent = 'Astra Talk is active in another window.';
			else {
				computerStatus.textContent = 'Reconnecting to the channel…';
				schedulePeerRecovery();
			}
		});
	}
	listenToPeer();
}

startComputerPeer().catch(error => {
	localPeerConnecting = false;
	refreshChannelMembers();
	computerStatus.textContent = error.message || String(error);
	trigger_error(error);
	console.error(`[Connect] Initialization failed: ${error.message}`);
});
