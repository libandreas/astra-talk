const APP_GUMROAD_PRODUCT_IDS = ['w8HQJOjf9HmufgHwFSsp5g=='];
const MSG_MANAGER_TRIAL_DAYS = 14;
const APP_MARKETPLACE_PURCHASE_URL = 'https://andreaspa.gumroad.com/l/astra-talk';
const MSG_MANAGER_TRIAL_APP_NAME = 'Astra Talk';

function channelLicenseMember(channel, expires) {
 try {
  const member = JSON.parse(localStorage.getItem('channel-license-member-' + channel));
  if (!member?.id || member.expires !== expires) return;
  const name = localStorage.getItem('astra-peer-name-' + channel + ':' + member.id) ?? member.name;
  return { id: member.id, name: name?.trim() || member.id };
 } catch (error) {
  console.warn('[License] ' + error.message);
 }
}

async function checkChannelTrial(channelId) {
 const coveredUntil = Number(await getStorageData(`.skia/active-peers-${channelId}.txt`));
 return coveredUntil > Date.now() || checkUserTrial();
}

document.addEventListener('DOMContentLoaded', () => {
 const channelStatus = document.getElementById('channel-license-status');
 let coverageTimer;
 let displayedChannel;
 async function refreshChannelStatus() {
  const channel = activeChatSessionId;
  if (displayedChannel !== channel) channelStatus.hidden = true;
  displayedChannel = channel;
  const expires = channel ? Number(await getStorageData(`.skia/active-peers-${channel}.txt`)) : 0;
  if (channel !== activeChatSessionId) return;
  clearTimeout(coverageTimer);
  const remaining = expires - Date.now();
  channelStatus.hidden = !(remaining > 0);
  if (channelStatus.hidden) return;
  const days = Math.ceil(remaining / trialDayMs);
  const member = channelLicenseMember(channel, expires);
  const label = 'Licensed via channel member' + (member ? ' · ' + member.name : '');
  channelStatus.textContent = days >= 7 ? label :
   `${label} · ${days} ${days === 1 ? 'day' : 'days'} of coverage left.`;
  coverageTimer = setTimeout(refreshChannelStatus, remaining - (days - 1) * trialDayMs);
 }
 document.addEventListener('active-group-changed', refreshChannelStatus);
 function refreshActiveChannelStatus(event) {
  if (event.detail === activeChatSessionId) refreshChannelStatus();
 }
 document.addEventListener('channel-license-renewed', refreshActiveChannelStatus);
 document.addEventListener('channel-license-name-changed', refreshActiveChannelStatus);
 document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshChannelStatus();
 });
 refreshChannelStatus();
 setInterval(refreshActiveLicenseIfNeeded, trialDayMs);
 navigator.locks.request(trialStorageKey, async () => {
  const raw = String(await getStorageData(trialStorageKey) || '').trimEnd();
  if (parseMsgManagerTextRecord(raw).trialStartedAt != null) return;
  const startedAt = Date.now();
  await setStorageData(trialStorageKey, (raw ? raw + '\n' : '') + 'trialStartedAt=' + startedAt);
  updateTrialStatus(startedAt);
 }).catch(error => trigger_error(error));
}, { once: true });

window.addEventListener('load', () => {
 const screen = document.getElementById('trial-license-screen');
 const closeButton = document.getElementById('close-trial-license');
 if (!screen) return;
 function closeTrial() {
  screen.hidden = true;
  document.getElementById(document.documentElement.dataset.inputMode === 'speech' ? 'speech-input-microphone' : 'settings-button').focus({ preventScroll: true });
 }
 closeButton.addEventListener('click', closeTrial);
 screen.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeTrial();
  if (event.key === 'Tab') {
   const buttons = [...screen.querySelectorAll('a[href], button, input')].filter(el => !el.closest('[hidden]'));
   const first = buttons[0], last = buttons[buttons.length - 1];
   if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
   else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
 });
 screen.querySelector('[data-usage-submit-license]').addEventListener('click', () => {
  closeTrial();
  openSettingsPanelUI();
  document.getElementById('license-key-input').scrollIntoView({ block: 'center' });
  document.getElementById('license-key-input').focus();
 });
 document.addEventListener('license-status-changed', event => {
  if (event.detail?.licensed && !screen.hidden) closeTrial();
 });
}, { once: true });
