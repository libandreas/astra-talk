performance.mark('astra-map-script-start');
console.info(`[PWA execution] ${document.currentScript.src} started | diagnostic=1`);
let latestPosition;
let locationSharingEnabled = false;

async function getSharedPosition(today = activeChatSessionId) {
	if (!today || !locationSharingEnabled) return;
	const stored = await getStorageData(getChatSessionJsonStorageKey(today));
	const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
	const position = sharedChannelPosition(history, await localPeerId);
	return locationSharingEnabled ? position : undefined;
}

document.addEventListener('DOMContentLoaded', () => {
	const composer = document.getElementById('chat-input-container');
	const speechInput = document.getElementById('speech-user-input');
	const editButton = document.getElementById('speech-input-edit');
	const showButton = document.getElementById('speech-input-show');
	const map = document.getElementById('speech-map');
	const [enableLocation, disableLocation] = map.querySelectorAll('.map-location-controls button');
	const preferenceKey = 'skia-location-enabled';
	let watchId = null;
	let generation = 0;

	const viewKey = 'skia-map-view';
	const locationZoom = 16;
	const savedView = JSON.parse(localStorage.getItem(viewKey));
	const channelMap = window.L?.map(map, {
		minZoom: 0,
		maxZoom: 19,
		zoomSnap: 0,
		rotate: true,
		touchRotate: false,
		compassBearing: false,
		rotateControl: { position: 'topright', closeOnZeroBearing: false }
	}).setView(savedView ? [savedView.latitude, savedView.longitude] : [0, 0], savedView?.zoom ?? 3);
	if (channelMap?.getBearing) {
		const compass = channelMap.rotateControl.getContainer().querySelector('a');
		compass.title = 'Reset north up';
		compass.setAttribute('aria-label', compass.title);
		let pointerId = null;
		let startX, startY, startBearing;
		let dragged = false;
		// Handle the compass drag here so it changes only the map bearing.
		for (const type of ['mousedown', 'touchstart']) {
			compass.addEventListener(type, event => event.stopImmediatePropagation(), true);
		}
		compass.addEventListener('pointerdown', event => {
			if (event.button !== 0 || pointerId !== null) return;
			pointerId = event.pointerId;
			compass.setPointerCapture(pointerId);
			startX = event.clientX;
			startY = event.clientY;
			startBearing = channelMap.getBearing();
			dragged = false;
		});
		compass.addEventListener('pointermove', event => {
			if (event.pointerId !== pointerId) return;
			const dx = event.clientX - startX;
			if (Math.hypot(dx, event.clientY - startY) > 4) dragged = true;
			if (dragged) channelMap.setBearing(startBearing + dx);
		});
		compass.addEventListener('lostpointercapture', () => { pointerId = null; });
		compass.addEventListener('click', event => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (!dragged || event.detail === 0) channelMap.setBearing(0);
		}, true);
		const key = '.skia/map-bearing.txt';
		let timer;
		let changed = false;
		let saving = Promise.resolve();
		channelMap.on('rotate', () => {
			changed = true;
			clearTimeout(timer);
			const bearing = channelMap.getBearing();
			timer = setTimeout(() => {
				saving = saving.then(() => setStorageData(key, String(bearing))).catch(error => trigger_error(error));
			}, 200);
		});
		getStorageData(key).then(value => {
			const bearing = Number(value);
			if (!changed && value != null && Number.isFinite(bearing)) channelMap.setBearing(bearing);
		}).catch(error => trigger_error(error));
	}
	const markers = new Map();
	let labelFrame = 0;
	function arrangeMapLabels() {
		if (labelFrame) return;
		labelFrame = requestAnimationFrame(() => {
			labelFrame = 0;
			const labels = [...markers.values()].map(marker => marker.getTooltip().getElement()).filter(Boolean);
			for (const label of labels) label.style.translate = '';
			const boxes = labels.map(label => ({ label, rect: label.getBoundingClientRect() }))
				.filter(({ rect }) => rect.height > 0)
				.sort((a, b) => b.rect.bottom - a.rect.bottom);
			const placed = [];
			const mapTop = map.getBoundingClientRect().top;
			for (const { label, rect } of boxes) {
				const neighbors = placed.filter(box => rect.left < box.right + 3 && rect.right > box.left - 3);
				let top = rect.top;
				for (const box of neighbors.sort((a, b) => b.top - a.top)) {
					if (top < box.bottom + 3 && top + rect.height > box.top - 3) top = box.top - rect.height - 3;
				}
				if (top < mapTop && top < rect.top) {
					top = rect.top;
					for (const box of neighbors.reverse()) {
						if (top < box.bottom + 3 && top + rect.height > box.top - 3) top = box.bottom + 3;
					}
				}
				placed.push({ left: rect.left, right: rect.right, top, bottom: top + rect.height });
				if (top !== rect.top) label.style.translate = `0 ${(top - rect.top) * label.offsetHeight / rect.height}px`;
			}
		});
	}
	let renderVersion = 0;
	const centerOnMe = document.createElement('button');
	let centerPending = true;
	function centerMapOnMe() {
		if (!channelMap || document.hidden || !locationSharingEnabled || !latestPosition ||
			!map.clientWidth || !map.clientHeight) return;
		channelMap.invalidateSize({ pan: false });
		channelMap.setView([latestPosition.latitude, latestPosition.longitude], locationZoom, { animate: false });
		centerPending = false;
		console.info(`[Map] Centered on device | channelActive=${Boolean(activeChatSessionId)} | zoom=${channelMap.getZoom()}`);
	}
	centerOnMe.type = 'button';
	centerOnMe.className = 'map-center-on-me';
	centerOnMe.title = 'My location';
	centerOnMe.setAttribute('aria-label', centerOnMe.title);
	centerOnMe.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1v4m0 14v4M1 12h4m14 0h4" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
	centerOnMe.disabled = true;
	if (channelMap) {
		L.DomEvent.disableClickPropagation(enableLocation.parentElement);
		channelMap.zoomControl.getContainer().append(centerOnMe);
		centerOnMe.addEventListener('click', centerMapOnMe);
		channelMap.attributionControl.setPrefix(false);
		const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			maxZoom: 19,
			referrerPolicy: 'strict-origin-when-cross-origin',
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
		});
		const unfinishedTiles = new Set();
		const retriedTiles = new WeakSet();
		let tileRetryTimer;
		// Στην επιστροφή μπορεί να εκκρεμούν αιτήματα χωρίς σφάλμα. Ξαναζητάμε μόνο τις εικόνες που λείπουν.
		function retryMapTiles(afterResume) {
			if (document.hidden || !navigator.onLine) return;
			channelMap.invalidateSize();
			for (const tile of unfinishedTiles) {
				if (!tile.isConnected || (tile.complete && tile.naturalWidth)) continue;
				if (!afterResume && (!tile.complete || retriedTiles.has(tile))) continue;
				retriedTiles.add(tile);
				const url = tile.src;
				tile.removeAttribute('src');
				tile.src = url;
			}
		}
		tiles.on('tileloadstart', ({ tile }) => unfinishedTiles.add(tile));
		tiles.on('tileload tileunload', ({ tile }) => unfinishedTiles.delete(tile));
		// Ένα σφάλμα φόρτωσης επιτρέπει μία καθυστερημένη επανάληψη ανά εικόνα, ώστε να μην επαναλαμβάνεται συνεχώς το ίδιο αίτημα.
		tiles.on('tileerror', ({ tile }) => {
			if (retriedTiles.has(tile) || tileRetryTimer) return;
			tileRetryTimer = setTimeout(() => {
				tileRetryTimer = undefined;
				retryMapTiles(false);
			}, 2000);
		});
		tiles.addTo(channelMap);
		let resumeFrame;
		// Η επιστροφή μπορεί να προκαλέσει πολλά συμβάντα μαζί. Αρκεί μία ενημέρωση του ορατού χάρτη.
		function resumeMapTiles() {
			if (document.hidden || resumeFrame) return;
			resumeFrame = requestAnimationFrame(() => {
				resumeFrame = undefined;
				if (centerPending) centerMapOnMe();
				retryMapTiles(true);
			});
		}
		document.addEventListener('visibilitychange', () => {
			if (document.hidden) centerPending = true;
			else resumeMapTiles();
		});
		document.addEventListener('resume', resumeMapTiles);
		window.addEventListener('pageshow', event => { if (event.persisted) resumeMapTiles(); });
		window.addEventListener('online', resumeMapTiles);
		channelMap.on('zoomend moveend rotate', arrangeMapLabels);
		channelMap.on('moveend', () => {
			if (!map.clientWidth || !map.clientHeight) return;
			const { lat, lng } = channelMap.getCenter();
			localStorage.setItem(viewKey, JSON.stringify({ latitude: lat, longitude: lng, zoom: channelMap.getZoom() }));
		});
		new ResizeObserver(() => {
			channelMap.invalidateSize();
			if (centerPending) centerMapOnMe();
			arrangeMapLabels();
		}).observe(map);
	}

	async function renderLocations(today) {
		if (!channelMap || today !== activeChatSessionId) return;
		const version = ++renderVersion;
		try {
			const [self, { displayName: ownName, vehicle: ownVehicle }, storedHistory, peers] = await Promise.all([
				localPeerId,
				readPersonalProfile(today),
				today ? getStorageData(getChatSessionJsonStorageKey(today)) : null, today ? getStorageData(`.skia/connected-peers-${channelFileId(today)}.json`) : null
			]);
			if (version !== renderVersion || today !== activeChatSessionId) return;
			const history = typeof storedHistory === 'string' ? JSON.parse(storedHistory) : storedHistory || [];
			const members = currentMembers(history, peers || [], self);
			const visible = new Map();
			for (const id of members.keys()) {
				const presence = getChannelMemberPresence(today, id, self);
				if (presence.position) visible.set(id, presence);
			}
			for (const [id, marker] of markers) {
				if (visible.has(id)) continue;
				marker.remove();
				markers.delete(id);
			}
			for (const [id, { position, dot, status }] of visible) {
				const point = [position.latitude, position.longitude];
				let marker = markers.get(id);
				if (!marker) {
					const label = document.createElement('a');
					label.style.textDecoration = 'none';
					label.href = '#member-profile';
					L.DomEvent.disableClickPropagation(label);
					label.addEventListener('click', event => {
						event.preventDefault();
						openMemberProfile(id, today);
					});
					marker = L.marker(point).addTo(channelMap).bindTooltip(label, {
						permanent: true, direction: 'top', interactive: true
					});
					marker.on('click', () => label.click());
					markers.set(id, marker);
				}
				const { name, vehicle } = channelMemberLabel(today, id, self, { displayName: ownName, vehicle: ownVehicle }, history, members);
				const label = marker.getTooltip().getContent();
				label.replaceChildren(dot, ` ${name}${vehicle ? ' - ' + vehicle : ''}`);
				if (!performance.getEntriesByName('astra-map-label-rendered', 'mark').length) {
					performance.mark('astra-map-label-rendered');
					console.info(`[PWA execution] First map label rendered | star=${label.childNodes[1]?.textContent.startsWith('*')}`);
				}
				label.setAttribute('aria-label', `${label.textContent.trim()}, ${status}`);
				marker.setLatLng(point);
			}
			arrangeMapLabels();
		} catch (error) {
			trigger_error(error);
		}
	}
	document.addEventListener('channel-locations-updated', ({ detail }) => renderLocations(detail));
	document.addEventListener('channel-member-presence-updated', ({ detail }) => renderLocations(detail));


	document.addEventListener('active-group-changed', async ({ detail: today }) => {
		renderVersion++;
		for (const marker of markers.values()) marker.remove();
		markers.clear();
		if (locationSharingEnabled && latestPosition) await recordSharedLocation(today, latestPosition);
		renderLocations(today);
	});
	document.addEventListener('username-saved', () => renderLocations(activeChatSessionId));

	async function recordSharedLocation(today, position) {
		if (!today) return;
		const peerId = await localPeerId;
		const { displayName } = await readPersonalProfile(today);
		const action = position ? 'enabled' : 'disabled';
		const { added } = await syncConversation(today, [], history => {
			if (!history.length) return [];
			const records = position ? [locationMeasurement(peerId, position)] : [];
			const last = history.findLast(entry => entry.peerId === peerId && entry.role === 'location-sharing');
			if (last?.action !== action) records.push({
				id: crypto.randomUUID(), role: 'location-sharing', action, peerId, displayName,
				sentAt: new Date().toISOString(), content: ''
			});
			return records;
		});
		if (!added.length) return;
		document.dispatchEvent(new CustomEvent('send-group-message', { detail: { type: 'history-merge', today, messages: added } }));
		if (today === activeChatSessionId && added.some(entry => entry.role === 'location-sharing')) await reloadChatFromStorage();
	}
	function recordLocationForChannels(position) {
		const channels = new Set([activeChatSessionId]);
		for (const link of links.values()) {
			if (link.ready && link.connection.open) channels.add(link.today);
		}
		return Promise.all(Array.from(channels, today => recordSharedLocation(today, position).catch(error => trigger_error(error))));
	}
	function showLocationState(enabled) {
		enableLocation.setAttribute('aria-pressed', String(enabled === true));
		disableLocation.setAttribute('aria-pressed', String(enabled === false));
	}
	function stopLocation(event) {
		generation++;
		if (watchId !== null) navigator.geolocation.clearWatch(watchId);
		watchId = null;
		locationSharingEnabled = false;
		centerPending = true;
		centerOnMe.disabled = true;
		if (localStorage.getItem(preferenceKey) !== 'false' || event?.type === 'click') recordLocationForChannels(null);
		localStorage.setItem(preferenceKey, 'false');
		showLocationState(false);
		document.dispatchEvent(new CustomEvent('local-location-changed', { detail: { notify: event?.type === 'click' } }));
		renderLocations(activeChatSessionId);
	}
	function startLocation(event) {
		if (watchId !== null) return;
		const current = ++generation;
		showLocationState(null);
		watchId = navigator.geolocation.watchPosition(async ({ coords, timestamp }) => {
			if (current !== generation) return;
			localStorage.setItem(preferenceKey, 'true');
			showLocationState(true);
			const firstLivePosition = !locationSharingEnabled;
			latestPosition = {
				latitude: coords.latitude,
				longitude: coords.longitude,
				accuracy: coords.accuracy,
				timestamp: new Date(timestamp).toISOString()
			};
			const recorded = recordLocationForChannels(latestPosition);
			locationSharingEnabled = true;
			centerOnMe.disabled = false;
			if (centerPending) centerMapOnMe();
			await recorded;
			if (current !== generation) return;
			renderLocations(activeChatSessionId);
			document.dispatchEvent(new CustomEvent('local-location-changed', { detail: { notify: firstLivePosition && event?.type === 'click' } }));
		}, error => {
			if (current !== generation) return;
			if (error.code === 1) stopLocation();
			trigger_warning(error.message);
		}, { maximumAge: 0, timeout: 15000 });
	}
	enableLocation.disabled = !navigator.geolocation;
	disableLocation.disabled = false;
	enableLocation.onclick = startLocation;
	disableLocation.onclick = stopLocation;
	if (navigator.permissions && navigator.geolocation) {
		navigator.permissions.query({ name: 'geolocation' }).then(permission => {
			function applyPermission() {
				if (watchId === null) return;
				if (permission.state === 'granted') {
					localStorage.setItem(preferenceKey, 'true');
					showLocationState(true);
				} else if (permission.state === 'denied' || locationSharingEnabled) stopLocation();
			}
			permission.addEventListener('change', applyPermission);
			applyPermission();
		}).catch(error => console.warn(`[Location] Permission status unavailable: ${error.message}`));
	}
	window.addEventListener('storage', event => {
		if (event.key !== preferenceKey) return;
		if (event.newValue === 'false') stopLocation();
		if (event.newValue === 'true' && navigator.geolocation) startLocation();
	});
	if (navigator.geolocation && localStorage.getItem(preferenceKey) !== 'false') startLocation();
	else showLocationState(false);

	function setInputMode(mode) {
		const openingHistory = mode === 'text' && document.documentElement.dataset.inputMode === 'speech';
		document.documentElement.dataset.inputMode = mode;
		for (const child of composer.children) {
			if (child === speechInput) {
				child.inert = mode !== 'speech';
			} else if (child.id !== 'permission-action-bar') {
				child.inert = mode === 'speech';
			}
		}
		if (openingHistory) {
			document.dispatchEvent(new Event('panel-navigation'));
			followChatEnd = true;
			syncChatContainerBottomSpacing();
			followChatIfNeeded();
		}
	}

	setInputMode('speech');
	const conversationBack = document.getElementById('conversation-back');
	document.addEventListener('locate-channel-member', ({ detail }) => {
		if (!channelMap || detail.today !== activeChatSessionId) return;
		closeAllModalsAndResetButtons();
		if (document.documentElement.dataset.inputMode !== 'speech') conversationBack.click();
		channelMap.invalidateSize({ pan: false });
		channelMap.panTo([detail.position.latitude, detail.position.longitude]);
	});
	const search = document.getElementById('conversation-search');
	const searchToggle = document.getElementById('conversation-search-toggle');
	const title = document.getElementById('conversation-title');
	function filterConversation() {
		const query = search.value.trim();
		const keys = query ? conversationSearchKeys(query).filter(Boolean) : [];
		for (const row of document.querySelectorAll('#chat-container > .message-wrapper')) {
			row.hidden = Boolean(query) && !keys.some(key => row.dataset.searchText?.includes(key));
		}
	}
	function setSearchOpen(open) {
		title.hidden = open;
		search.hidden = !open;
		searchToggle.setAttribute('aria-expanded', String(open));
		searchToggle.textContent = open ? '❌' : '🔍';
		searchToggle.title = open ? 'Close search' : 'Search';
		searchToggle.setAttribute('aria-label', searchToggle.title);
		if (open) {
			search.focus();
		} else {
			search.value = '';
			filterConversation();
		}
	}
	searchToggle.addEventListener('click', () => setSearchOpen(search.hidden));
	search.addEventListener('input', filterConversation);
	search.addEventListener('keydown', event => {
		if (event.key === 'Enter') event.preventDefault();
		if (event.key === 'Escape') {
			event.preventDefault();
			setSearchOpen(false);
			searchToggle.focus();
		}
	});
	document.addEventListener('chat-done', filterConversation);
	document.addEventListener('active-group-changed', () => {
		setSearchOpen(false);
		setInputMode('speech');
		centerPending = true;
		centerMapOnMe();
	});
	const conversationDate = document.getElementById('conversation-date');
	let summaryDay = '';
	document.addEventListener('active-group-changed', () => { summaryDay = ''; });
	function conversationDayEntries() {
		const entries = [];
		let rowDate = '';
		for (const row of document.querySelectorAll('#chat-container > .message-wrapper')) {
			rowDate = row.querySelector('.chat-day-label')?.dateTime || rowDate;
			if (summaryDay && rowDate !== summaryDay) continue;
			const header = row.querySelector('.model-name, small.chat-timestamp-row');
			const body = row.querySelector('.user-content, .ai-content');
			const parts = Array.from(header?.childNodes || [], node => node.textContent.trim());
			if (body) {
				for (const item of body.children) parts.push(item.getAttribute('aria-label') || item.textContent.trim());
			}
			const line = parts.filter(Boolean).join(' ');
			if (line) entries.push(line);
		}
		return entries;
	}
	const copyDay = document.getElementById('copy-day');
	let copyReset;
	copyDay.addEventListener('click', async () => {
		const entries = conversationDayEntries();
		if (!entries.length) return trigger_warning('No conversation history for this date.');
		try {
			await navigator.clipboard.writeText(entries.join('\n'));
			copyDay.textContent = '✔️';
			copyDay.setAttribute('aria-label', 'Copied');
			clearTimeout(copyReset);
			copyReset = setTimeout(() => {
				copyDay.textContent = '📋';
				copyDay.setAttribute('aria-label', 'Copy conversation');
			}, 1500);
		} catch (error) {
			trigger_error(error);
		}
	});
	document.getElementById('summarize-day').addEventListener('click', () => {
		const entries = conversationDayEntries();
		if (!entries.length) {
			trigger_warning('No conversation history for this date.');
			return;
		}
		const url = new URL('https://chatgpt.com/');
		const prompt = 'Summarize the following conversation, focusing on the key action items.\n\n';
		url.searchParams.set('q', prompt);
		let remaining = 8000 - url.href.length;
		const excerpt = [];
		for (let i = entries.length - 1; i >= 0; i--) {
			let line = '';
			for (const letter of entries[i]) {
				const size = new URLSearchParams({ q: letter }).toString().length - 2;
				if (size > remaining) break;
				line += letter;
				remaining -= size;
			}
			if (line) excerpt.unshift(line);
			if (line.length < entries[i].length || remaining <= 3) break;
			remaining -= 3;
		}
		url.searchParams.set('q', prompt + excerpt.join('\n'));
		window.open(url.href, '_blank', 'noopener,noreferrer');
	});
	conversationDate.addEventListener('click', () => {
		conversationDate.setCustomValidity('');
		if (conversationDate.showPicker && navigator.userActivation?.isActive) {
			try {
				conversationDate.showPicker();
			} catch (error) {
				if (error.name !== 'SecurityError') throw error;
			}
		}
	});
	conversationDate.addEventListener('change', () => {
		if (!conversationDate.value) return;
		const day = document.querySelector(`#chat-container .chat-day-label[datetime="${conversationDate.value}"]`);
		if (day) {
			summaryDay = conversationDate.value;
			setSearchOpen(false);
			followChatEnd = false;
			day.scrollIntoView({ block: 'start' });
		} else {
			conversationDate.setCustomValidity('No conversation history for this date.');
			conversationDate.reportValidity();
		}
		conversationDate.value = '';
		conversationDate.setCustomValidity('');
	});
	for (const [button, mode] of [[editButton, 'text'], [showButton, 'speech'], [conversationBack, 'speech']]) {
		button.addEventListener('click', () => {
			setInputMode(mode);
		});
	}
});
