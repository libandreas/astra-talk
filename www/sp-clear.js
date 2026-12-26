document.getElementById('rename-channel-form').addEventListener('submit', async event => {
	event.preventDefault();
	const today = activeChatSessionId;
	const title = document.getElementById('current-channel-name').value.trim();
	if (!today || !title) return;
	try {
		const peerId = await localPeerId;
			const actorName = (await readPersonalProfile(today)).displayName || peerId;
		const { messages, added } = await syncConversation(today, [], history => {
			if (!history.length || channelTitleFromHistory(history) === title) return [];
			return [{ id: crypto.randomUUID(), role: 'channel', action: 'renamed', title,
				peerId, actorName, sentAt: new Date().toISOString(), content: '' }];
		});
		if (!added.length) return;
		document.dispatchEvent(new CustomEvent('send-group-message', { detail: { type: 'history-merge', today, messages: added } }));
		if (today === activeChatSessionId) {
			setActiveChannelTitle(channelTitleFromHistory(messages));
			await reloadChatFromStorage();
			closeAllModalsAndResetButtons();
		}
		trigger_correct(`Channel renamed to “${title}”.`);
	} catch (error) { trigger_error(error); }
});
