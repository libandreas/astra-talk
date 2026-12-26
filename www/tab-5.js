const APP_SIGNED_LICENSE_PRODUCT = 'astra';
const APP_GUMROAD_PRODUCT_IDS = ['w8HQJOjf9HmufgHwFSsp5g=='];
const MSG_MANAGER_TRIAL_DAYS = 14;
const APP_MARKETPLACE_PURCHASE_URL = 'https://andreaspa.gumroad.com/l/astra-talk';
const MSG_MANAGER_TRIAL_APP_NAME = 'Astra Talk';

async function ensureChannelLicense(channelId) {
 const record = channelRecords.get(channelId);
 if (!record) throw new Error('Unknown channel.');
 const age = Date.now() - record.verifiedAt;
 if (age >= 0 && age < trialDayMs) return;
 if (!record.checking) {
  record.checking = verifyChannelKey(channelId).then(() => rememberChannel(channelId))
   .finally(() => { delete record.checking; });
 }
 await record.checking;
}

document.addEventListener('DOMContentLoaded', () => {
 setInterval(refreshActiveLicenseIfNeeded, trialDayMs);
 navigator.locks.request(trialStorageKey, async () => {
  const raw = String(await getStorageData(trialStorageKey) || '').trimEnd();
  if (parseMsgManagerTextRecord(raw).trialStartedAt != null) return;
  const startedAt = Date.now();
  await setStorageData(trialStorageKey, (raw ? raw + '\n' : '') + 'trialStartedAt=' + startedAt);
  updateTrialStatus(startedAt);
 }).catch(error => trigger_error(error));
}, { once: true });
