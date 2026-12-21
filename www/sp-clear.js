// πρώην chat-clear.js
// Shared clear/new-chat behavior for apps that use the chat container.

async function resetChatUiForNewSession() {
	if (typeof closeAllModalsAndResetButtons === 'function') {
		closeAllModalsAndResetButtons();
	}

	if (typeof update_chat_loading === 'function') {
		update_chat_loading(false);
	}
	await reloadChatFromStorage();

}

async function clearChatForNewSession(title) {
	if (isChatSaving) return;
	const previousSessionId = typeof activeChatSessionId === 'string' ? activeChatSessionId : 'unknown';
	console.log(`[ChatClear] start | previousSessionId=${previousSessionId || 'none'}`);
	if (typeof startNewChatSession === 'function') {
		await startNewChatSession(title);
	}
	await resetChatUiForNewSession();
	const newSessionId = typeof activeChatSessionId === 'string' ? activeChatSessionId : 'unknown';
	console.log(`[ChatClear] complete | sessionId=${newSessionId || 'none'}`);
}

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

document.getElementById('new-group-form').addEventListener('submit', async event => {
	event.preventDefault();
	const form = event.currentTarget;
	const button = document.getElementById('new-group-button');
	if (isChatSaving || button.disabled) return;
	button.disabled = true;
	try {
		const title = document.getElementById('new-group-title').value.trim();
		await clearChatForNewSession(title);
		form.reset();
		trigger_correct(`Channel “${document.getElementById('conversation-title').innerHTML}” created.`);
	} catch (error) {
		trigger_error(error);
	} finally {
		button.disabled = false;
	}
});
