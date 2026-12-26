async function readPersonalProfile(channelId) {
	const profile = channelId && await getStorageData(`.skia/profile-${channelFileId(channelId)}.json`);
	return { displayName: profile?.displayName ?? '' };
}

async function savePersonalProfile(channelId, name) {
	const displayName = name.trim().replace(/\s+/gu, ' ');
	const profile = { displayName };
	await setStorageData(`.skia/profile-${channelFileId(channelId)}.json`, profile);
	document.dispatchEvent(new CustomEvent('username-saved', { detail: channelId }));
	return profile;
}

function channelMemberLabel(today, id, self, personal, history, members) {
	if (id === self) return personal?.displayName?.trim() || id;
	const details = links.get(today + ':' + id)?.profile;
	const profile = details && typeof details.displayName === 'string' ? details : latestMemberDetails(history, id);
	const savedName = localStorage.getItem('astra-peer-name-' + channelFileId(today) + ':' + id);
	const name = savedName ?? profile?.displayName ?? members.get(id);
	return name || id;
}

function latestMemberDetails(history, peerId) {
	return history.findLast(entry => entry.peerId === peerId && !entry.deleted &&
		(entry.role === 'user' && typeof entry.displayName === 'string' ||
			entry.role === 'membership' && ['created', 'joined'].includes(entry.action)));
}
