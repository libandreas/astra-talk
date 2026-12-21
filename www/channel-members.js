function isChannelBlocked(history, user) {
	return history.findLast(entry => entry.role === 'membership' && entry.peerId === user &&
		(entry.action === 'blocked' || entry.action === 'unblocked'))?.action === 'blocked';
}

function currentMembers(history, knownPeers, localPeer) {
	const members = new Map(knownPeers.map(id => [id, id]));
	if (localPeer && !history.some(entry => entry.role === 'membership' && entry.action === 'created')) {
		members.set(localPeer, localPeer);
	}
	const blocked = new Set();
	for (const entry of history) {
		if (entry.role === 'membership') {
			if (entry.action === 'blocked') {
				blocked.add(entry.peerId);
				members.delete(entry.peerId);
			}
			if (entry.action === 'unblocked') blocked.delete(entry.peerId);
			if (blocked.has(entry.peerId)) continue;
			if (entry.action === 'removed' || entry.action === 'left') members.delete(entry.peerId);
			if (entry.action === 'created' || entry.action === 'joined') members.set(entry.peerId, entry.displayName || entry.peerId);
		} else if (entry.role === 'user' && members.has(entry.peerId) && entry.displayName) {
			members.set(entry.peerId, entry.displayName);
		}
	}
	return members;
}
