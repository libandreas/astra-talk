let panelHistoryPosition = null;
let followChatEnd = true;
let lastChatScrollY = window.scrollY;

document.addEventListener('DOMContentLoaded', () => {
	const installAstraTalkButton = document.getElementById('install-astra-talk');
	if (!installAstraTalkButton) return;
	let pendingInstallPrompt = null;
	const label = installAstraTalkButton.querySelector('.install-app-label');
	if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) label.textContent = 'Installed';

	window.addEventListener('beforeinstallprompt', event => {
		event.preventDefault();
		pendingInstallPrompt = event;
		label.textContent = 'Install App';
		installAstraTalkButton.disabled = false;
	});

	installAstraTalkButton.addEventListener('click', async () => {
		if (!pendingInstallPrompt) return;
		const installPrompt = pendingInstallPrompt;
		pendingInstallPrompt = null;
		installAstraTalkButton.disabled = true;
		label.textContent = 'Please wait...';
		try {
			await installPrompt.prompt();
			await installPrompt.userChoice;
		} catch (error) {
			console.warn(`Unable to open the installation prompt: ${error.message}`);
		} finally {
			if (label.textContent === 'Please wait...') label.textContent = 'Install App';
		}
	});

	window.addEventListener('appinstalled', () => {
		pendingInstallPrompt = null;
		installAstraTalkButton.disabled = true;
		label.textContent = 'Installed';
		const menu = document.getElementById('nav');
		if (menu.classList.contains('open')) {
			setTimeout(() => {
				if (menu.classList.contains('open')) document.getElementById('menux').click();
			}, 1000);
		}
	});
});

window.addEventListener('load', () => {
	const menuButton = document.getElementById('menud');
	const closeButton = document.getElementById('menux');
	const menu = document.getElementById('nav');
	const connectButton = document.getElementById('connect-button');
	const connectPanel = document.getElementById('connect-panel');
	connectButton.addEventListener('click', async () => {
		const wasOpen = isPanelOpen(connectPanel);
		closeAllModalsAndResetButtons(!wasOpen);
		if (wasOpen) return;
		connectPanel.style.display = 'block';
		connectPanel.classList.add('open');
		document.dispatchEvent(new Event('panel-navigation'));
		connectButton.setAttribute('aria-expanded', 'true');
		connectButton.setAttribute('aria-label', 'Close Connect');
		connectButton.firstChild.nodeValue = '❌';
		try {
			if (!await ensureActiveChatSession()) return;
		} catch (error) {
			trigger_error(error);
		}
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape' && isPanelOpen(connectPanel)) {
			closeAllModalsAndResetButtons();
			connectButton.focus({ preventScroll: true });
		}
	});
	menuButton.addEventListener('click', () => {
		closeAllModalsAndResetButtons(true);
		open_menu_new();
		menu.classList.add('open');
		document.dispatchEvent(new Event('panel-navigation'));
		menuButton.setAttribute('aria-expanded', 'true');
		closeButton.focus({ preventScroll: true });
	});
	closeButton.addEventListener('click', () => {
		closeAllModalsAndResetButtons();
		menuButton.focus({ preventScroll: true });
	});
	document.getElementById('mobile-block').addEventListener('click', () => {
		closeAllModalsAndResetButtons();
		menuButton.focus({ preventScroll: true });
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape' && isPanelOpen(menu)) {
			closeAllModalsAndResetButtons();
			menuButton.focus({ preventScroll: true });
		}
	});
});

function getOpenPanels() {
	return [
		document.getElementById('connect-panel'),
		document.getElementById('settingsdiv')
	].filter(Boolean);
}

function isPanelOpen(panel) {
	return panel.style.display === 'block' || panel.classList.contains('open');
}

function chatEndIsVisible() {
	return document.getElementById('chat-container').getBoundingClientRect().bottom <= window.innerHeight + 2;
}

function followChatIfNeeded() {
	if (!followChatEnd || panelHistoryPosition || document.documentElement.dataset.inputMode !== 'text') return;
	const chat = document.getElementById('chat-container');
	if (chat.getBoundingClientRect().bottom > window.innerHeight + 1) {
		chat.scrollIntoView({ block: 'end', behavior: 'instant' });
		lastChatScrollY = window.scrollY;
	}
}

window.addEventListener('scroll', () => {
	const currentY = window.scrollY;
	if (!panelHistoryPosition && document.documentElement.dataset.inputMode === 'text') {
		if (chatEndIsVisible()) followChatEnd = true;
		else if (currentY < lastChatScrollY) followChatEnd = false;
	}
	lastChatScrollY = currentY;
}, { passive: true });

function restorePanelHistoryPosition() {
	const position = panelHistoryPosition;
	panelHistoryPosition = null;
	if (!position || document.documentElement.dataset.inputMode !== 'text' || activeChatSessionId !== position.channel) return;
	followChatEnd = position.atEnd;
	if (followChatEnd) followChatIfNeeded();
	else window.scrollTo({ top: position.top, behavior: 'instant' });
}

function closeSettingsPanelUI() {
	const settingsDiv = document.getElementById('settingsdiv');
	const settingsButton = document.getElementById('settings-button');
	if (!settingsDiv || settingsDiv.style.display !== 'block') {
		return false;
	}

	settingsDiv.style.display = 'none';
	settingsDiv.classList.remove('open');
	if (settingsButton) {
		settingsButton.firstChild.nodeValue = '📻';
	}
	restorePanelHistoryPosition();
	return true;
}

// Settings panel
window.addEventListener("load", function () {
	const settingsButton = document.getElementById('settings-button');
	const settingsDiv = document.getElementById('settingsdiv');

	if (settingsButton && settingsDiv) {
		settingsButton.addEventListener('click', async function (e) {
			e.preventDefault();

			if (settingsDiv.style.display === 'block') {
				closeSettingsPanelUI();
			} else {
				openSettingsPanelUI();
			}
		});

		document.addEventListener('keydown', function (event) {
			if (event.key === 'Escape') {
				closeSettingsPanelUI();
			}
		});
	}
});

function update_chat_loading(loading = false) {
	const sendButton = document.getElementById('send-button');
	const inputContainer = document.getElementById('chat-input-container');
	sendButton.disabled = loading;
	inputContainer.classList.toggle('loading', loading);
}

function setProgressPanelState(containerId, text = '', expanded = false) {
	const container = document.getElementById(containerId);
	if (!container) {
		return;
	}

	const textSpan = container.querySelector('.text');
	if (textSpan) {
		textSpan.textContent = String(text || '');
	}

	container.classList.toggle('expanded', expanded);
	container.classList.toggle('collapsed', !expanded);
}

function showOcrProcessingStatus(text = '') {
	setProgressPanelState('processing-container', text, true);
}

function hideOcrProcessingStatus() {
	setProgressPanelState('processing-container', '', false);
}

function showOcrDownloadStatus(text = '') {
	setProgressPanelState('download-container', text, true);
}

function hideOcrDownloadStatus() {
	setProgressPanelState('download-container', '', false);
}

window.showOcrProcessingStatus = showOcrProcessingStatus;
window.hideOcrProcessingStatus = hideOcrProcessingStatus;
window.showOcrDownloadStatus = showOcrDownloadStatus;
window.hideOcrDownloadStatus = hideOcrDownloadStatus;

/**
 * Loads user input from unified storage and populates the chat input field.
 * Handles newline conversion to contenteditable format.
 */
async function reloadUserInputFromStorage() {
	const userInput = document.getElementById("user-input");
	if (!userInput) return;

	try {
		const savedInput = await getStorageData('.skia/input.htm');

		if (savedInput !== null && savedInput.trim() !== '') {
			let displayContent = savedInput
				.replace(/\r\n/g, '\n')
				.split('\n')
				.map(line => line || '')
				.join('</div><div>')
				.split('||PLACEHOLDER||')
				.join('');

			if (displayContent) {
				displayContent = '<div>' + displayContent + '</div>';
			}
			displayContent = displayContent.replace(/<div><\/div>/g, '<div><br></div>');

			if (userInput.innerHTML !== displayContent) {
				userInput.innerHTML = displayContent;
				numberAttachmentChips(userInput);
				console.log(`[View] composer-restored | chars=${String(userInput.textContent || '').length}`);
				// Update undo stack variable if accessible
				if (typeof lastContent !== 'undefined') {
					lastContent = displayContent;
				}
			}
		}

		if (typeof syncUserInputPlaceholderState === 'function') {
			syncUserInputPlaceholderState(userInput);
		}
	} catch (e) {
		console.error('[View] Error loading user input:', e.message || 'Error loading user input');
	}
}

// Auto scroll functionality
let composerResizeObserver = null;
let composerResizeRafId = 0;
function getComposerReservedSpace() {
	const composer = document.getElementById('chat-input-container');
	if (!composer) return 0;
	const composerTop = composer.getBoundingClientRect().top;
	return Math.ceil(window.innerHeight - composerTop) + 20;
}

function syncChatContainerBottomSpacing() {
	const chatContainer = document.getElementById('chat-container');
	if (!chatContainer) {
		return;
	}
	const paddingBottom = `${getComposerReservedSpace()}px`;
	if (chatContainer.style.paddingBottom !== paddingBottom) {
		chatContainer.style.paddingBottom = paddingBottom;
	}
}


function setupComposerSpacingObserver() {
	if (composerResizeObserver) {
		composerResizeObserver.disconnect();
		composerResizeObserver = null;
	}

	if (typeof ResizeObserver === 'undefined') {
		syncChatContainerBottomSpacing();
		return;
	}

	const observedElements = [
		document.getElementById('chat-input-container'),
		document.getElementById('chat-container')
	].filter(Boolean);

	if (observedElements.length === 0) {
		syncChatContainerBottomSpacing();
		return;
	}

	composerResizeObserver = new ResizeObserver(() => {
		if (composerResizeRafId) {
			cancelAnimationFrame(composerResizeRafId);
		}
		composerResizeRafId = requestAnimationFrame(() => {
			composerResizeRafId = 0;
			syncChatContainerBottomSpacing();
			followChatIfNeeded();
		});
	});
	observedElements.forEach((element) => composerResizeObserver.observe(element));
	syncChatContainerBottomSpacing();
}


window.addEventListener('load', () => {
	syncChatContainerBottomSpacing();
	setupComposerSpacingObserver();
});

window.addEventListener('resize', () => {
	syncChatContainerBottomSpacing();
}, { passive: true });

window.addEventListener('pagehide', event => {
	if (event.persisted) return;
	if (composerResizeObserver) {
		composerResizeObserver.disconnect();
		composerResizeObserver = null;
	}
	if (composerResizeRafId) {
		cancelAnimationFrame(composerResizeRafId);
		composerResizeRafId = 0;
	}
});


// Simple CRC32 function for JavaScript
function Utf8Encode(string) {
	string = string.replace(/\r\n/g, "\n");
	var utftext = "";

	for (var n = 0; n < string.length; n++) {
		var c = string.charCodeAt(n);
		if (c < 128) {
			utftext += String.fromCharCode(c);
		} else if ((c > 127) && (c < 2048)) {
			utftext += String.fromCharCode((c >> 6) | 192);
			utftext += String.fromCharCode((c & 63) | 128);
		} else {
			utftext += String.fromCharCode((c >> 12) | 224);
			utftext += String.fromCharCode(((c >> 6) & 63) | 128);
			utftext += String.fromCharCode((c & 63) | 128);
		}
	}
	return utftext;
};

function crc32(str) {
	str = Utf8Encode(str);
	var table = "00000000 77073096 EE0E612C 990951BA 076DC419 706AF48F E963A535 9E6495A3 0EDB8832 79DCB8A4 E0D5E91E 97D2D988 09B64C2B 7EB17CBD E7B82D07 90BF1D91 1DB71064 6AB020F2 F3B97148 84BE41DE 1ADAD47D 6DDDE4EB F4D4B551 83D385C7 136C9856 646BA8C0 FD62F97A 8A65C9EC 14015C4F 63066CD9 FA0F3D63 8D080DF5 3B6E20C8 4C69105E D56041E4 A2677172 3C03E4D1 4B04D447 D20D85FD A50AB56B 35B5A8FA 42B2986C DBBBC9D6 ACBCF940 32D86CE3 45DF5C75 DCD60DCF ABD13D59 26D930AC 51DE003A C8D75180 BFD06116 21B4F4B5 56B3C423 CFBA9599 B8BDA50F 2802B89E 5F058808 C60CD9B2 B10BE924 2F6F7C87 58684C11 C1611DAB B6662D3D 76DC4190 01DB7106 98D220BC EFD5102A 71B18589 06B6B51F 9FBFE4A5 E8B8D433 7807C9A2 0F00F934 9609A88E E10E9818 7F6A0DBB 086D3D2D 91646C97 E6635C01 6B6B51F4 1C6C6162 856530D8 F262004E 6C0695ED 1B01A57B 8208F4C1 F50FC457 65B0D9C6 12B7E950 8BBEB8EA FCB9887C 62DD1DDF 15DA2D49 8CD37CF3 FBD44C65 4DB26158 3AB551CE A3BC0074 D4BB30E2 4ADFA541 3DD895D7 A4D1C46D D3D6F4FB 4369E96A 346ED9FC AD678846 DA60B8D0 44042D73 33031DE5 AA0A4C5F DD0D7CC9 5005713C 270241AA BE0B1010 C90C2086 5768B525 206F85B3 B966D409 CE61E49F 5EDEF90E 29D9C998 B0D09822 C7D7A8B4 59B33D17 2EB40D81 B7BD5C3B C0BA6CAD EDB88320 9ABFB3B6 03B6E20C 74B1D29A EAD54739 9DD277AF 04DB2615 73DC1683 E3630B12 94643B84 0D6D6A3E 7A6A5AA8 E40ECF0B 9309FF9D 0A00AE27 7D079EB1 F00F9344 8708A3D2 1E01F268 6906C2FE F762575D 806567CB 196C3671 6E6B06E7 FED41B76 89D32BE0 10DA7A5A 67DD4ACC F9B9DF6F 8EBEEFF9 17B7BE43 60B08ED5 D6D6A3E8 A1D1937E 38D8C2C4 4FDFF252 D1BB67F1 A6BC5767 3FB506DD 48B2364B D80D2BDA AF0A1B4C 36034AF6 41047A60 DF60EFC3 A867DF55 316E8EEF 4669BE79 CB61B38C BC66831A 256FD2A0 5268E236 CC0C7795 BB0B4703 220216B9 5505262F C5BA3BBE B2BD0B28 2BB45A92 5CB36A04 C2D7FFA7 B5D0CF31 2CD99E8B 5BDEAE1D 9B64C2B0 EC63F226 756AA39C 026D930A 9C0906A9 EB0E363F 72076785 05005713 95BF4A82 E2B87A14 7BB12BAE 0CB61B38 92D28E9B E5D5BE0D 7CDCEFB7 0BDBDF21 86D3D2D4 F1D4E242 68DDB3F8 1FDA836E 81BE16CD F6B9265B 6FB077E1 18B74777 88085AE6 FF0F6A70 66063BCA 11010B5C 8F659EFF F862AE69 616BFFD3 166CCF45 A00AE278 D70DD2EE 4E048354 3903B3C2 A7672661 D06016F7 4969474D 3E6E77DB AED16A4A D9D65ADC 40DF0B66 37D83BF0 A9BCAE53 DEBB9EC5 47B2CF7F 30B5FFE9 BDBDF21C CABAC28A 53B39330 24B4A3A6 BAD03605 CDD70693 54DE5729 23D967BF B3667A2E C4614AB8 5D681B02 2A6F2B94 B40BBE37 C30C8EA1 5A05DF1B 2D02EF8D";
	var crc = 0;
	var x = 0;
	var y = 0;

	crc = crc ^ (-1);
	for (var i = 0, iTop = str.length; i < iTop; i++) {
		y = (crc ^ str.charCodeAt(i)) & 0xFF;
		x = "0x" + table.substr(y * 9, 8);
		crc = (crc >>> 8) ^ x;
	}

	return (crc ^ (-1)) >>> 0;
};

// Textarea auto-resize
function resizeTextarea3() {

	// Always get the fresh element from the DOM using id=user-input, never use cached/stale references
	const element = document.getElementById("user-input");
	if (!element) {
		return;
	}

	const elementWidth = element.offsetWidth;

	if (elementWidth < 50) {
		// Element is likely in a hidden/collapsed container, skip resize
		return;
	}

	// Count the actual text content (excluding HTML tags)
	const textContent = element.textContent || '';
	const characterCount = textContent.length;

	// If less than 2 characters, don't resize - just use minimum height
	if (characterCount < 2) {
		element.style.height = '23px';
		element.style.overflowY = 'hidden';
		return;
	}

	const MIN_HEIGHT = 23; // Minimum height matching CSS min-height

	// Temporarily set height to 0 to get accurate scrollHeight measurement
	// Using 'auto' can cause issues with contenteditable divs
	element.style.height = '0';

	// Calculate content height based on current scrollHeight
	const contentHeight = element.scrollHeight;

	// Apply the full content height so the composer always grows with its text.
	const newHeight = Math.max(MIN_HEIGHT, contentHeight);
	element.style.height = newHeight + 'px';

	element.style.overflowY = 'hidden';
}

// Listen for input events
document.addEventListener("DOMContentLoaded", () => {
	const userInput = document.getElementById("user-input");
	userInput?.addEventListener("input", () => resizeTextarea3());
});

// Keep the composer close to native editing behavior and persist edits in every environment.
document.addEventListener("DOMContentLoaded", async function () {
	const userInput = document.getElementById("user-input");
	if (!userInput) return;

	let saveInputTimeout = null;

	userInput.addEventListener("input", function () {
		numberAttachmentChips(this);
		clearTimeout(saveInputTimeout);
		const contentToSave = this.innerHTML;
		saveInputTimeout = setTimeout(() => {
			setStorageData('.skia/input.htm', contentToSave).catch(err => console.error('[View] Failed to save user input:', err?.message || err));
		}, 400);
	});

	userInput.addEventListener("blur", function () {
		try {
			clearTimeout(saveInputTimeout);
			const contentToSave = this.innerHTML;
			setStorageData('.skia/input.htm', contentToSave).catch(err => console.error('[View] Failed to save user input on blur:', err?.message || err));
		} catch (e) {
			console.error('[View] Failed while saving user input on blur:', e.message || e);
		}
	});

	userInput.addEventListener("paste", function (e) {
		const clipboardData = e.clipboardData || window.clipboardData;
		if (!clipboardData) return;

		const files = Array.from(clipboardData.files);
		if (files.length) {
			e.preventDefault();
			attachFilesToComposer(files);
			return;
		}
		const pastedText = clipboardData.getData('text/plain');
		if (!pastedText) return;

		e.preventDefault();

		userInput.focus();
		userInput.appendChild(document.createTextNode(pastedText));

		const range = document.createRange();
		const selection = window.getSelection();
		range.selectNodeContents(userInput);
		range.collapse(false);
		selection.removeAllRanges();
		selection.addRange(range);

		userInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
		resizeTextarea3();
	});
});

// Utility function to close all modals and reset their buttons
function closeAllModalsAndResetButtons(openingPanel = false) {
	if (openingPanel && !panelHistoryPosition && document.documentElement.dataset.inputMode === 'text') {
		panelHistoryPosition = { channel: activeChatSessionId, top: window.scrollY, atEnd: followChatEnd || chatEndIsVisible() };
	}
	close_menu_new();
	document.getElementById('nav').classList.remove('open');
	document.getElementById('menud').setAttribute('aria-expanded', 'false');
	// Modals
	const modals = [
		document.getElementById('connect-panel'),
		document.getElementById('settingsdiv')
	];
	modals.forEach(div => {
		if (div) {
			div.style.display = 'none';
			div.classList.remove('open');
		}
	});

	if (!openingPanel) restorePanelHistoryPosition();

	// Buttons
	const connectButton = document.getElementById('connect-button');
	connectButton.setAttribute('aria-expanded', 'false');
	connectButton.setAttribute('aria-label', 'Connect Peer');
	connectButton.firstChild.nodeValue = '📲';
	const settingsButton = document.getElementById('settings-button');
	if (settingsButton) settingsButton.firstChild.nodeValue = '📻';

}

document.addEventListener('DOMContentLoaded', () => {
	const select = document.getElementById('chat-theme');
	const savedEngine = selectedTranscriptionEngine();
	if (savedEngine !== localStorage.getItem('astra-talk-transcription-engine')) {
		localStorage.setItem('astra-talk-transcription-engine', savedEngine);
	}
	for (const radio of document.querySelectorAll('input[name="transcription-engine"]')) {
		radio.checked = radio.value === savedEngine;
		radio.addEventListener('change', () => {
			if (radio.checked) selectTranscriptionEngine(radio.value);
		});
	}
	const deviceTheme = window.matchMedia('(prefers-color-scheme: dark)');
	const saved = localStorage.getItem('astra-talk-theme');
	select.value = saved === 'light' || saved === 'dark' ? saved : 'system';

	function applyTheme() {
		const deviceColor = deviceTheme.matches ? 'dark' : 'light';
		document.documentElement.dataset.theme = select.value === 'system' ? deviceColor : select.value;
	}

	select.addEventListener('change', () => {
		applyTheme();
		localStorage.setItem('astra-talk-theme', select.value);
	});
	deviceTheme.addEventListener('change', applyTheme);
	applyTheme();
});

// Voice input language
const DEFAULT_LANGUAGE_STORAGE_KEY = '.skia/language.txt';
async function initializeDefaultLanguageSetting() {
	const chatLanguageSelect = document.getElementById('chat-language');
	if (!chatLanguageSelect) {
		return;
	}

	try {
		const storedLanguage = String(await getStorageData(DEFAULT_LANGUAGE_STORAGE_KEY) || '').trim();
		if (storedLanguage && Array.from(chatLanguageSelect.options).some((option) => option.value === storedLanguage)) {
			chatLanguageSelect.value = storedLanguage;
		} else if (!storedLanguage) {
			chatLanguageSelect.value = 'auto';
			await setStorageData(DEFAULT_LANGUAGE_STORAGE_KEY, 'auto');
		} else {
			chatLanguageSelect.value = 'auto';
		}
	} catch (error) {
		console.error('[View] Failed to load default chat language:', error?.message || error);
	}

	chatLanguageSelect.addEventListener('change', () => {
		restartTranscriptions();
		saveDefaultLanguagePreference().catch(err => console.error('[View] Failed to save default language preference:', err?.message || err));
	});
}

async function saveDefaultLanguagePreference() {
	const chatLanguageSelect = document.getElementById('chat-language');
	if (!chatLanguageSelect) {
		return;
	}

	const selectedLanguage = String(chatLanguageSelect.value || '').trim();
	const safeLanguage = Array.from(chatLanguageSelect.options).some((option) => option.value === selectedLanguage) ? selectedLanguage : 'auto';
	if (safeLanguage !== selectedLanguage) {
		chatLanguageSelect.value = safeLanguage;
	}

	await setStorageData(DEFAULT_LANGUAGE_STORAGE_KEY, safeLanguage);
	console.log(`[View] setting-changed | setting=language | value=${safeLanguage}`);
}

document.addEventListener('DOMContentLoaded', async function () {
	const username = document.getElementById('chat-username');
	const save = document.getElementById('save-chat-username');
	const dialog = document.getElementById('channel-name-prompt');
	const nameInput = document.getElementById('channel-display-name');
	const licenseInput = document.getElementById('channel-license-key');
	const enterLicense = dialog.querySelector('[data-usage-submit-license]');
	const settings = document.getElementById('settingsdiv');
	const closePrompt = dialog.querySelector('.close-button');
	const submitName = dialog.querySelector('[type="submit"]');
	const errorText = dialog.querySelector('[role="alert"]');
	const composer = document.getElementById('user-input');
	const speechBar = document.getElementById('speech-user-input');
	let current;
	let pending = false;
	let promptedForDraft = false;
	let caret;

	let expiredChannel = '';
	let previewing = false;
	function openPrompt(creating, expired = false, preview = false) {
		previewing = preview;
		expiredChannel = expired && !preview ? activeChatSessionId : '';
		const demoEnded = preview || (expired && channelRecords.get(expiredChannel).error === DEMO_EXPIRED_MESSAGE);
		dialog.querySelector('.ufo-error-icon').textContent = expired ? '🔑' : '👤';
		document.getElementById('name-prompt-title').textContent = expired ?
			(demoEnded ? 'The free trial period has ended.' : 'License required') :
			creating ? 'Create a channel' : 'Enter a name';
		const description = document.getElementById('name-prompt-description');
		description.textContent = expired
			? 'Purchase a license or enter your existing license key to continue using this channel in Astra Talk.'
			: creating && requestedChannelId ? 'Your license is included. Enter your name to start the new channel.'
			: creating ? 'Enter a name and a valid license key to start a channel. Leave the license key empty to try the 24-hour demo.'
				: 'Choose how other members see you in this channel.';
		nameInput.disabled = nameInput.hidden = nameInput.labels[0].hidden = expired;
		licenseInput.disabled = licenseInput.hidden = licenseInput.labels[0].hidden = !creating;
		document.getElementById('channel-license-note').hidden = !expired;
		enterLicense.hidden = !expired;
		submitName.hidden = expired;
		closePrompt.hidden = creating && !requestedChannelId;
		submitName.textContent = creating ? '🛸 Start' : 'Save name';
		submitName.disabled = false;
		errorText.hidden = true;
		if (!preview) nameInput.form.reset();
		if (!dialog.open) dialog.showModal();
		if (expired) enterLicense.focus();
	}

	async function showLicensePrompt(today) {
		const record = channelRecords.get(today);
		if (!record || activeChatSessionId !== today || !licenseBlocked(record) ||
			(expiredChannel === today && (dialog.open || isPanelOpen(settings)))) return;
		openPrompt(false, true);
		if (record.error === CHANNEL_LICENSE_REQUIRED_MESSAGE || record.error === DEMO_EXPIRED_MESSAGE) return;
		trigger_error(record.error);
		const notice = document.body.firstElementChild;
		if (notice?.matches('.erh-notification.erh-error')) dialog.append(notice);
	}

	document.addEventListener('preview-demo-expired', () => {
		if (expiredChannel || openingInvitation || isPanelOpen(settings)) return;
		const previous = dialog.open ? { name: nameInput.value, key: licenseInput.value, creating: !licenseInput.disabled } : null;
		const today = activeChatSessionId;
		openPrompt(false, true, true);
		function restorePreview() {
			if (!previewing || today !== activeChatSessionId) return;
			previewing = false;
			if (previous) {
				openPrompt(previous.creating);
				nameInput.value = previous.name;
				licenseInput.value = previous.key;
			}
		}
		dialog.addEventListener('close', () => {
			if (!isPanelOpen(settings)) return restorePreview();
			const observer = new MutationObserver(() => {
				if (isPanelOpen(settings)) return;
				observer.disconnect();
				restorePreview();
			});
			observer.observe(settings, { attributes: true, attributeFilter: ['class'] });
		}, { once: true });
	}, { once: true });

	enterLicense.addEventListener('click', () => {
		dialog.close();
		openSettingsPanelUI();
		document.getElementById('license-settings').scrollIntoView({ block: 'center' });
		document.getElementById('license-key-input').focus({ preventScroll: true });
	});

	document.addEventListener('license-required', ({ detail }) => showLicensePrompt(detail).catch(trigger_error));
	document.addEventListener('channel-upgraded', ({ detail }) => {
		if (expiredChannel !== detail) return;
		expiredChannel = '';
		if (dialog.open) dialog.close();
		else closeSettingsPanelUI();
		showNamePrompt();
	});

	document.addEventListener('channel-required', () => {
		if (!dialog.open && !activeChatSessionId && !openingInvitation) {
			openPrompt(true);
			if (initialChannelLicense) {
				licenseInput.value = initialChannelLicense;
				licenseInput.readOnly = Boolean(requestedChannelId);
				if (!requestedChannelId) initialChannelLicense = '';
			}
		}
	});

	function showNamePrompt() {
		if (expiredChannel || !current?.profile || current.today !== activeChatSessionId || current.profile.displayName?.trim() ||
			current.saving || dialog.open) return;
		pending = document.hidden || !!speechBar.dataset.recording;
		if (pending) return;
		const selection = window.getSelection();
		caret = document.activeElement === composer && selection?.rangeCount && composer.contains(selection.anchorNode)
			? selection.getRangeAt(0).cloneRange() : null;
		openPrompt(false);
	}

	closePrompt.addEventListener('click', () => {
		if (requestedChannelId && !submitName.disabled) {
			requestedChannelId = '';
			initialChannelLicense = '';
			licenseInput.readOnly = false;
			dialog.close();
			ensureActiveChatSession().then(() => reloadChatFromStorage()).catch(trigger_error);
			return;
		}
		if (activeChatSessionId) dialog.close();
	});
	dialog.addEventListener('cancel', event => {
		if (!previewing && !activeChatSessionId) event.preventDefault();
	});
	dialog.addEventListener('keydown', event => {
		if (event.key === 'Escape') event.stopPropagation();
	});
	dialog.addEventListener('close', () => {
		if (!dialog.open) expiredChannel = '';
		if (dialog.open || !caret || !composer.contains(caret.commonAncestorContainer)) return;
		composer.focus({ preventScroll: true });
		const selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(caret);
		caret = null;
	});
	document.addEventListener('visibilitychange', () => {
		if (pending && !document.hidden) showNamePrompt();
	});
	document.addEventListener('channel-voice-stop', () => {
		if (pending) queueMicrotask(showNamePrompt);
	});

	function promptForDraft() {
		if (promptedForDraft || isUserInputEffectivelyEmpty(composer)) return;
		promptedForDraft = true;
		showNamePrompt();
	}
	composer.addEventListener('input', event => {
		if (event.isComposing) return;
		if (isUserInputEffectivelyEmpty(composer)) promptedForDraft = false;
		else if (event.inputType?.startsWith('insert')) promptForDraft();
	});
	composer.addEventListener('compositionend', promptForDraft);
	composer.addEventListener('attachments-added', () => {
		promptedForDraft = true;
		showNamePrompt();
	});
	document.addEventListener('send-group-message', ({ detail }) => {
		if (detail.type !== 'new-group-message' || detail.today !== activeChatSessionId) return;
		if (detail.message.audioExtension) showNamePrompt();
		else if (!promptedForDraft) promptForDraft();
	});
	document.addEventListener('camera-photo-sent', ({ detail }) => {
		if (detail === activeChatSessionId) showNamePrompt();
	});
	document.addEventListener('local-location-changed', ({ detail }) => {
		if (detail.notify && locationSharingEnabled) showNamePrompt();
	});

	async function loadProfile(today) {
		const channel = current = { today };
		pending = false;
		promptedForDraft = false;
		caret = null;
		expiredChannel = '';
		if (dialog.open) dialog.close();
		username.value = '';
		save.disabled = true;
		if (!today) return;
		try {
			const profile = await readPersonalProfile(today);
			if (current !== channel || activeChatSessionId !== today) return;
			channel.profile = profile;
			username.value = profile.displayName ?? '';
			save.disabled = submitName.disabled = false;
			showNamePrompt();
		} catch (error) {
			trigger_error(error);
		}
	}
	document.addEventListener('active-group-changed', ({ detail }) => loadProfile(detail));

	async function saveProfile(event) {
		event.preventDefault();
		const fromPrompt = event.currentTarget === nameInput.form;
		if (fromPrompt && (expiredChannel || previewing)) return;
		if (fromPrompt && !licenseInput.disabled) {
			if (submitName.disabled) return;
			const label = submitName.textContent;
			submitName.disabled = true;
			nameInput.readOnly = licenseInput.readOnly = true;
			errorText.hidden = true;
			try {
				submitName.textContent = licenseInput.value.trim() ? 'Checking license…' : 'Starting demo…';
				await createLocalChannel(nameInput.value, licenseInput.value);
				if (activeChatSessionId) await reloadChatFromStorage();
			} catch (error) {
				if (!dialog.open || expiredChannel) trigger_error(error);
				else {
					errorText.textContent = formatOriginalError(error);
					errorText.hidden = false;
				}
			} finally {
				nameInput.readOnly = false;
				licenseInput.readOnly = Boolean(requestedChannelId);
				if (!licenseInput.disabled) submitName.textContent = label;
				submitName.disabled = false;
			}
			return;
		}
		const channel = current;
		if (!channel?.profile || channel.saving || channel.today !== activeChatSessionId) return;
		const name = fromPrompt ? nameInput.value : username.value;
		channel.saving = true;
		save.disabled = submitName.disabled = true;
		try {
			channel.profile = await savePersonalProfile(channel.today, name);
			if (current !== channel) return;
			username.value = channel.profile.displayName;
			if (!username.value) promptedForDraft = false;
			pending = false;
			if (fromPrompt) dialog.close();
			else closeSettingsPanelUI();
			trigger_correct('Peer name saved.');
		} catch (error) {
			if (fromPrompt && current === channel && dialog.open) {
				errorText.textContent = formatOriginalError(error);
				errorText.hidden = false;
			} else trigger_error(error);
		} finally {
			channel.saving = false;
			if (current === channel) save.disabled = submitName.disabled = false;
		}
	}
	save.form.addEventListener('submit', saveProfile);
	nameInput.form.addEventListener('submit', saveProfile);
	if (activeChatSessionId) await loadProfile(activeChatSessionId);
	else await ensureActiveChatSession().catch(error => trigger_error(error));
	await initializeDefaultLanguageSetting();
	restartTranscriptions();
});

function isUserInputEffectivelyEmpty(element) {
	if (!element) {
		return true;
	}

	const invisibleCharsRegex = /[\u200B\u200C\u200D\uFEFF\u00A0\u2060\u180E\u2000-\u200A\u202F\u205F\u3000]/g;
	const text = String(element.textContent || '')
		.replace(invisibleCharsRegex, '')
		.trim();
	const placeholder = String(element.dataset.placeholder || '').trim();

	if (placeholder && text === placeholder && element.querySelectorAll('.tool-command-tag, .slash-command-chip').length === 0) {
		return true;
	}

	if (text !== '') {
		return false;
	}

	const normalizedHtml = String(element.innerHTML || '')
		.replace(/&nbsp;/gi, '')
		.replace(invisibleCharsRegex, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\s+/g, '')
		.toLowerCase();

	if (normalizedHtml === '') {
		return true;
	}

	const strippedHtml = normalizedHtml
		.replace(/<br\s*\/?>/g, '')
		.replace(/<(div|p)><\/\1>/g, '')
		.replace(/<(div|p)><br><\/\1>/g, '');

	return strippedHtml === '';
}

function syncUserInputPlaceholderState(element = document.getElementById('user-input')) {
	if (!element) {
		return true;
	}

	const placeholder = String(element.dataset.placeholder || '').trim();
	if (placeholder && String(element.textContent || '').trim() === placeholder && element.querySelectorAll('.tool-command-tag, .slash-command-chip').length === 0) {
		element.replaceChildren();
	}

	const shouldShowPlaceholder = isUserInputEffectivelyEmpty(element);
	element.classList.toggle('empty', shouldShowPlaceholder);
	return shouldShowPlaceholder;
}

if (typeof window !== 'undefined') {
	window.isUserInputEffectivelyEmpty = isUserInputEffectivelyEmpty;
	window.syncUserInputPlaceholderState = syncUserInputPlaceholderState;
}

/**
 * Manages placeholder text for contenteditable div elements.
 * Since contenteditable doesn't support native placeholder attribute,
 * this implements a custom placeholder using CSS and JavaScript.
 */
function initContentEditablePlaceholder() {
	['user-input'].forEach((inputId) => {
		const userInput = document.getElementById(inputId);
		if (!userInput) {
			return;
		}

		const updatePlaceholder = () => syncUserInputPlaceholderState(userInput);

		if (!userInput.__placeholderHandlersBound) {
			userInput.addEventListener('input', updatePlaceholder);
			userInput.addEventListener('focus', updatePlaceholder);
			userInput.addEventListener('blur', updatePlaceholder);
			userInput.addEventListener('paste', () => {
				setTimeout(updatePlaceholder, 0);
			});
			userInput.__placeholderHandlersBound = true;
		}

		if (userInput.__placeholderObserver) {
			userInput.__placeholderObserver.disconnect();
		}

		userInput.__placeholderObserver = new MutationObserver(() => {
			updatePlaceholder();
		});

		userInput.__placeholderObserver.observe(userInput, {
			childList: true,
			subtree: true,
			characterData: true
		});

		updatePlaceholder();
		setTimeout(updatePlaceholder, 0);
	});
}

// Initialize on page load
window.addEventListener('load', initContentEditablePlaceholder);

// Re-initialize on chat-done event to ensure it works after dynamic updates
document.addEventListener('chat-done', initContentEditablePlaceholder);


function isChromeExtension() { return false; }

function openSettingsPanelUI() {
	const settingsDiv = document.getElementById('settingsdiv');
	const settingsButton = document.getElementById('settings-button');

	if (settingsDiv && settingsButton) {
		if (isPanelOpen(settingsDiv)) return;
		console.log('[View] settings-open');
		closeAllModalsAndResetButtons(true);
		settingsDiv.style.display = 'block';
		settingsDiv.classList.add('open');
		document.dispatchEvent(new Event('panel-navigation'));
		settingsButton.firstChild.nodeValue = '❌';
		document.getElementById('chat-username').focus({ preventScroll: true });
		return true;
	}

	return false;
}

window.addEventListener('load', function () {
	const openTarget = new URLSearchParams(window.location.search).get('open');
	if (openTarget !== 'settings') {
		return;
	}

	openSettingsPanelUI();
	const url = new URL(window.location.href);
	url.searchParams.delete('open');
	window.history.replaceState(history.state, '', url.toString());
});

/**
 * Setup close buttons for error overlays.
 */
function setupCloseErrorPopup() {
	const closeButtons = document.querySelectorAll('#nice-msg-screen .close-popup');

	closeButtons.forEach(closeButton => {
		closeButton.addEventListener('click', function (e) {
			e.preventDefault();
			e.stopPropagation();

			const parentScreen = this.closest('#nice-msg-screen');
			if (parentScreen) {
				parentScreen.style.display = 'none';
			}

		});
	});
}

window.addEventListener('load', function () {
	setupCloseErrorPopup();
});

document.addEventListener('chat-done', function () {
	setupCloseErrorPopup();
});

/**
 * Patch: Clean up user input if it contains only whitespace or line endings
 * This ensures the input matches the empty CSS classes when there's no actual content
 */
function cleanupUserInputWhitespace() {
	const userInput = document.getElementById('user-input');
	if (!userInput) return;

	// Get the text content and check if it's only whitespace/line endings
	const textContent = userInput.textContent || '';

	// Remove invisible characters:
	// \u200B - Zero-width space
	// \u200C - Zero-width non-joiner
	// \u200D - Zero-width joiner
	// \uFEFF - Byte order mark / Zero-width no-break space
	// \u00A0 - Non-breaking space
	// \u2060 - Word joiner
	// \u180E - Mongolian vowel separator
	// \u2000-\u200A - Various width spaces
	// \u202F - Narrow no-break space
	// \u205F - Medium mathematical space
	// \u3000 - Ideographic space
	const cleanedContent = textContent
		.replace(/[\u200B\u200C\u200D\uFEFF\u00A0\u2060\u180E\u2000-\u200A\u202F\u205F\u3000]/g, '')
		.trim();

	// If the content is empty after trimming and removing invisible chars, clear the innerHTML completely
	if (cleanedContent === '') {
		userInput.innerHTML = '';
	}
}
window.addEventListener('load', function () {
	cleanupUserInputWhitespace();
});

// Fire cleanup on input events (typing, backspace, delete, etc.)
document.addEventListener('DOMContentLoaded', function () {
	const userInput = document.getElementById('user-input');
	if (userInput) {
		// Fire on input event (includes typing, backspace, paste, etc.)
		userInput.addEventListener('input', function () {
			cleanupUserInputWhitespace();
		});

		// Also fire on keyup to catch backspace and delete
		userInput.addEventListener('keyup', function () {
			cleanupUserInputWhitespace();
		});
	}
});

// Smart UI update: Reload storage only when user returns to the page
window.addEventListener('load', function () {
	// 1. When tab/page becomes visible
	document.addEventListener('visibilitychange', async () => {
		if (document.visibilityState === 'visible') {
		}
	});
});

// Listener for cross-tab UI updates
function wrapUrlsInMessages() {

	// Find AI message content areas only; user messages should remain exact plain text.
	const contentAreas = document.querySelectorAll('.user-content');

	// URL regex pattern to match http:// and https:// URLs
	// Matches URLs that are not already part of href attributes
	const urlPattern = /(https?:\/\/[^\s<>"]+)/g;
	const exactUrlPattern = /^https?:\/\/[^\s<>"]+$/i;

	contentAreas.forEach(contentArea => {
		// Process all text nodes within the content area
		const walker = document.createTreeWalker(
			contentArea,
			NodeFilter.SHOW_TEXT,
			{
				acceptNode: function (node) {
					// Tool locations may contain URLs, but the rest of each tool stays untouched.
					let parent = node.parentElement;
					while (parent && parent !== contentArea) {
						if (parent.tagName === 'A') {
							return NodeFilter.FILTER_REJECT;
						}
						if (parent.hasAttribute('status') && !node.parentElement?.closest('location')) {
							return NodeFilter.FILTER_REJECT;
						}
						parent = parent.parentElement;
					}
					return NodeFilter.FILTER_ACCEPT;
				}
			}
		);

		const textNodes = [];
		let currentNode;
		while (currentNode = walker.nextNode()) {
			textNodes.push(currentNode);
		}

		// Process each text node
		textNodes.forEach(textNode => {
			const text = textNode.textContent;
			if (!text) return;

			// Check if the text contains URLs
			if (urlPattern.test(text)) {
				urlPattern.lastIndex = 0;
				const fragment = document.createDocumentFragment();

				// Split by URL regex (capturing group keeps the URLs in the array)
				const parts = text.split(urlPattern);

				let textBeforePart = '';
				parts.forEach(part => {
					if (exactUrlPattern.test(part)) {
						if (textBeforePart.slice(-1) === '@') {
							
							fragment.appendChild(document.createTextNode(part));
							textBeforePart += part;
							return;
						}

						// This part is a URL
						const anchor = document.createElement('a');
						anchor.href = part;
						anchor.textContent = part;
						anchor.target = '_blank';
						anchor.rel = 'noopener noreferrer';
						fragment.appendChild(anchor);
						textBeforePart += part;
					} else {
						// This part is regular text
						if (part.length > 0) {
							fragment.appendChild(document.createTextNode(part));
						}
						textBeforePart += part;
					}
				});

				// Replace the text node with the new fragment
				textNode.parentNode.replaceChild(fragment, textNode);
			}
		});
	});
}


// Wrap URLs on page load and after chat updates.
window.addEventListener('load', wrapUrlsInMessages);
document.addEventListener('chat-done', () => {
	wrapUrlsInMessages();
});

window.addEventListener('load', function () {
	const panels = [document.getElementById('nav'), ...getOpenPanels()];
	const buttons = { nav: 'menud', 'connect-panel': 'connect-button',
		settingsdiv: 'settings-button' };
	const root = document.documentElement;
	let goingBack = false;
	let restoringNavigation = false;

	function syncNavigation() {
		if (goingBack || restoringNavigation) return;
		const mode = root.dataset.inputMode;
		let current = history.state?.astraNavigation;
		if (!current) {
			current = { mode: 'speech', panel: '', depth: 0 };
			history.replaceState({ ...history.state, astraNavigation: current }, '');
		}
		const panel = panels.find(isPanelOpen)?.id || '';
		if (mode === current.mode && panel === current.panel) return;
		const depth = Number(mode === 'text') + Number(Boolean(panel));
		const difference = depth - current.depth;
		if (difference < 0) {
			goingBack = true;
			history.go(difference);
			return;
		}
		if (difference === 2) {
			history.pushState({ ...history.state, astraNavigation: { mode, panel: '', depth: 1 } }, '', '#conversation');
		}
		const state = { ...history.state, astraNavigation: { mode, panel, depth } };
		const address = new URL(location.href);
		address.hash = panel || (mode === 'text' ? 'conversation' : '');
		if (difference > 0) history.pushState(state, '', address);
		else history.replaceState(state, '', address);
	}

	function showNavigation(target) {
		restoringNavigation = true;
		try {
			const open = panels.find(isPanelOpen)?.id || '';
			if (open && open !== target.panel) closeAllModalsAndResetButtons();
			if (root.dataset.inputMode !== target.mode) {
				document.getElementById(target.mode === 'text' ? 'speech-input-edit' : 'conversation-back').click();
			}
			if (target.panel && open !== target.panel) {
				document.getElementById(buttons[target.panel])?.click();
			}
		} finally {
			restoringNavigation = false;
		}
	}

	const saved = history.state?.astraNavigation;
	if (saved && saved.mode === root.dataset.inputMode) showNavigation(saved);
	else {
		const base = new URL(location.href);
		if (saved) base.hash = '';
		history.replaceState({ ...history.state, astraNavigation: { mode: 'speech', panel: '', depth: 0 } }, '', base);
		syncNavigation();
	}
	const observer = new MutationObserver(syncNavigation);
	document.addEventListener('panel-navigation', syncNavigation);
	for (const panel of panels) observer.observe(panel, { attributes: true, attributeFilter: ['style', 'class'] });
	observer.observe(root, { attributes: true, attributeFilter: ['data-input-mode'] });
	window.addEventListener('popstate', event => {
		goingBack = false;
		if (event.state?.astraNavigation) showNavigation(event.state.astraNavigation);
	});
	document.addEventListener('keydown', event => {
		if (event.key !== 'Backspace' || event.defaultPrevented || event.isComposing ||
			event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
			event.target.isContentEditable || event.target.closest?.('input, textarea, select, [role="textbox"]') ||
			!history.state?.astraNavigation?.depth) return;
		event.preventDefault();
		if (!goingBack && !event.repeat) {
			goingBack = true;
			history.back();
		}
	});
});

window.addEventListener('load', () => {
	console.log('[View] ready');
});

