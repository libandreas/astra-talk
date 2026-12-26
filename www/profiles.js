async function readPersonalProfile(channelId) {
	return (channelId && await getStorageData(`.skia/profile-${channelFileId(channelId)}.json`)) || { displayName: '', vehicle: '' };
}

async function savePersonalProfile(channelId, name, vehicle) {
	const displayName = name.trim().replace(/\s+/gu, ' ').replace(/\p{L}[\p{L}\p{M}]*/gu, word =>
		word[0].toLocaleUpperCase() + word.slice(1).toLocaleLowerCase());
	const profile = { displayName, vehicle };
	await setStorageData(`.skia/profile-${channelFileId(channelId)}.json`, profile);
	document.dispatchEvent(new CustomEvent('username-saved', { detail: channelId }));
	return profile;
}

function channelMemberLabel(today, id, self, personal, history, members) {
	if (id === self) return { name: personal?.displayName?.trim() || id, vehicle: personal?.vehicle };
	const details = links.get(today + ':' + id)?.profile;
	const profile = details && typeof details.displayName === 'string' ? details : latestMemberDetails(history, id);
	const savedName = localStorage.getItem('astra-peer-name-' + channelFileId(today) + ':' + id);
	const name = savedName ?? profile?.displayName ?? members.get(id);
	return { name: name || id, vehicle: profile?.vehicle };
}

function latestMemberDetails(history, peerId) {
	return history.findLast(entry => entry.peerId === peerId && !entry.deleted &&
		(entry.role === 'user' && typeof entry.displayName === 'string' ||
			entry.role === 'membership' && ['created', 'joined'].includes(entry.action)));
}
