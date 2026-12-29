// Shared by Ceres Assistant and Image Editor. Keep all three camera files identical.
// Application-specific photo handling belongs in the opener, not in this file.
// Integration: open camera-5.html from the same origin and define
// window.onCameraPhoto({ dataUrl, mimeType }) in the opening application.
// Resolve after saving the photo; reject to display an error and keep the camera open.
const cameraPreview = document.getElementById('camera-preview');
const takePhotoButton = document.getElementById('take-photo-button');
const cameraStatus = document.getElementById('camera-status');
const switchCameraButton = document.getElementById('switch-camera-button');
const cameraLightButton = document.getElementById('camera-light-button');
// Keep preferences in the opening page so they survive closing this popup.
const cameraPreferences = window.opener
	? (window.opener.cameraWindowPreferences ??= { deviceId: '', torch: false })
	: { deviceId: '', torch: false };
let cameraStream = null;
let cameras = [];
let activeCameraId = '';
const qrMode = new URLSearchParams(location.search).get('qr-mode') === 'yes';
const qrConsole = window.opener?.console ?? console;
if (qrMode) qrConsole.info('[QR] camera-5.js build=20261213.1 | scanner opened');
const qrFrame = document.getElementById('qr-frame');
const qrRetry = document.getElementById('qr-retry');
let scanVersion = 0;
let decoder;

async function scanInvitations(version) {
	const canvas = document.createElement('canvas');
	const context = canvas.getContext('2d', { willReadFrequently: true });
	qrFrame.hidden = !qrMode;
	qrRetry.hidden = true;
	while (version === scanVersion) {
		const scale = Math.max(cameraPreview.clientWidth / cameraPreview.videoWidth,
			cameraPreview.clientHeight / cameraPreview.videoHeight);
		const side = qrMode ? Math.round(qrFrame.clientWidth / scale)
			: Math.round(Math.min(cameraPreview.clientWidth, cameraPreview.clientHeight) / scale);
		let result;
		if (capturedFrame.hidden && side > 0 && Number.isFinite(side) && cameraPreview.readyState >= 2) {
			canvas.width = canvas.height = Math.min(640, side);
			context.drawImage(cameraPreview, (cameraPreview.videoWidth - side) / 2,
				(cameraPreview.videoHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
			// Use the bundled Html5Qrcode canvas decoder with the existing preview stream.
			result = await decoder.decodeRobustlyAsync(canvas).catch(() => null);
		}
		if (version !== scanVersion) return;
		if (capturedFrame.hidden && result && /^https?:\/\//i.test(result.text)) {
			let url;
			try { url = new URL(result.text); } catch { url = null; }
			const appUrl = new URL('index.html', window.location.href);
			const params = url?.searchParams;
			const setup = params && !params.has('pd') && !params.has('tk') && params.get('ls')?.trim();
			if (url?.origin === appUrl.origin && url.pathname === appUrl.pathname &&
				/^\d{14}$/.test(params.get('today') || '') && (setup || (/^[a-zA-Z0-9_-]+$/.test(params.get('pd') || '') && params.get('tk')))) {
				qrFrame.hidden = true;
				cameraStatus.textContent = 'Connecting…';
				qrConsole.info(`[QR] Code scanned | camera-5.js build=20261213.1 | opener=${Boolean(window.opener && !window.opener.closed)}`);
				takePhotoButton.disabled = switchCameraButton.disabled = cameraLightButton.disabled = true;
				try {
					if (setup) {
						if (!window.opener || window.opener.closed) throw new Error('Open the camera from the active connection window.');
						appUrl.search = new URLSearchParams({ today: params.get('today'), ls: setup });
						window.opener.location.assign(appUrl.href);
						window.close();
						return;
					}
					const detail = { url: url.href };
					window.opener?.dispatchEvent(new CustomEvent('camera-invitation', { detail }));
					qrConsole.info(`[QR] Invitation dispatched | handler=${Boolean(detail.connection)}`);
					if (!detail.connection) throw new Error('Open the camera from the active connection window.');
					await detail.connection;
					if (version !== scanVersion) return;
					cameraStatus.textContent = 'Connected';
					qrConsole.info('[QR] Scanner connected');
					setTimeout(() => window.close(), 650);
				} catch (error) {
					if (version !== scanVersion) return;
					cameraStatus.textContent = error.message;
					qrConsole.error(`[QR] Scanner failed | code=${error.code ?? error.name} | error=${error.message}`);
					takePhotoButton.disabled = false;
					switchCameraButton.disabled = cameras.length < 2;
					cameraLightButton.disabled = cameraStream.getVideoTracks()[0].getCapabilities?.().torch !== true;
					qrRetry.hidden = false;
				}
				return;
			}
		}
		await new Promise(resolve => setTimeout(resolve, qrMode ? 100 : 300));
	}
}

window.addEventListener('pagehide', () => {
	scanVersion++;
	if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
});

async function startCamera(deviceId = null) {
	const version = ++scanVersion;
	qrRetry.hidden = qrFrame.hidden = true;
	takePhotoButton.disabled = true;
	switchCameraButton.disabled = true;
	cameraLightButton.disabled = true;
	cameraLightButton.setAttribute('aria-pressed', 'false');
	cameraStatus.textContent = 'Opening camera…';
	try {
		if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
		cameraPreview.srcObject = null;
		if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser or connection.');
		cameraStream = await navigator.mediaDevices.getUserMedia({
			video: deviceId !== null
				? { deviceId: { exact: deviceId } }
				: cameraPreferences.deviceId ? { deviceId: { ideal: cameraPreferences.deviceId } } : { facingMode: { ideal: 'environment' } },
			audio: false
		});
		cameraPreview.srcObject = cameraStream;
		await cameraPreview.play();
		const track = cameraStream.getVideoTracks()[0];
		cameraPreview.classList.toggle('mirrored', track.getSettings().facingMode === 'user');
		activeCameraId = track.getSettings().deviceId;
		cameras = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'videoinput');
		cameraPreferences.deviceId = activeCameraId;
		const supportsTorch = track.getCapabilities?.().torch === true;
		cameraStatus.textContent = '';
		if (supportsTorch && (track.getSettings().torch === true) !== cameraPreferences.torch) {
			try {
				await track.applyConstraints({ torch: { exact: cameraPreferences.torch } });
			} catch (error) {
				cameraStatus.textContent = 'Could not restore camera light.';
				console.error(`[Camera] Light restore failed: ${error.name}: ${error.message}`);
			}
		}
		takePhotoButton.disabled = false;
		cameraLightButton.disabled = !supportsTorch;
		cameraLightButton.setAttribute('aria-pressed', String(track.getSettings().torch === true));
		if (decoder) scanInvitations(version).catch(error => {
			if (version !== scanVersion) return;
			cameraStatus.textContent = error.message;
			qrRetry.hidden = false;
		});
	} catch (error) {
		if (error.name === 'NotFoundError') {
			cameraStatus.textContent = 'No camera found.';
		} else if (error.name === 'NotAllowedError') {
			cameraStatus.textContent = 'Camera access denied. Enable camera access in the browser.';
		} else if (error.name === 'NotReadableError') {
			cameraStatus.textContent = 'Camera unavailable. It may be in use by another application.';
		} else {
			cameraStatus.textContent = `Could not open camera: ${error.message}`;
		}
		console.error(`[Camera] Open failed: ${error.name}: ${error.message}`);
	} finally {
		switchCameraButton.disabled = cameras.length < 2;
	}
}

switchCameraButton.addEventListener('click', () => {
	const currentIndex = cameras.findIndex(device => device.deviceId === activeCameraId);
	const nextCamera = cameras[(currentIndex + 1) % cameras.length];
	startCamera(nextCamera.deviceId);
});

if (qrMode) document.body.classList.add('qr-mode');
if (typeof Html5Qrcode === 'function') {
	decoder = new Html5Qrcode('qr-frame', { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] }).qrcode;
}
if (qrMode && !decoder) cameraStatus.textContent = 'Could not load QR scanner.';
else startCamera();
qrRetry.addEventListener('click', () => {
	cameraStatus.textContent = '';
	scanInvitations(++scanVersion);
});

const capturedFrame = document.getElementById('captured-frame');
let capturedAt;
cameraLightButton.addEventListener('click', async () => {
	const track = cameraStream.getVideoTracks()[0];
	if (!capturedFrame.hidden) {
		capturedFrame.hidden = true;
		document.body.classList.remove('review-photo');
		takePhotoButton.textContent = '';
		takePhotoButton.setAttribute('aria-label', 'Take photo');
		cameraLightButton.title = 'Camera light';
		cameraLightButton.setAttribute('aria-label', cameraLightButton.title);
		cameraLightButton.setAttribute('aria-pressed', String(track.getSettings().torch === true));
		cameraLightButton.disabled = track.getCapabilities?.().torch !== true;
		switchCameraButton.disabled = cameras.length < 2;
		cameraStatus.textContent = '';
		return;
	}
	const torch = track.getSettings().torch !== true;
	cameraLightButton.disabled = true;
	switchCameraButton.disabled = true;
	takePhotoButton.disabled = true;
	cameraStatus.textContent = '';
	try {
		await track.applyConstraints({ torch: { exact: torch } });
		cameraPreferences.torch = track.getSettings().torch === true;
	} catch (error) {
		cameraStatus.textContent = 'Could not change camera light.';
		console.error(`[Camera] Light control failed: ${error.name}: ${error.message}`);
	} finally {
		cameraLightButton.setAttribute('aria-pressed', String(track.getSettings().torch === true));
		cameraLightButton.disabled = false;
		switchCameraButton.disabled = cameras.length < 2;
		takePhotoButton.disabled = false;
	}
});

takePhotoButton.addEventListener('click', async () => {
	takePhotoButton.disabled = true;
	switchCameraButton.disabled = true;
	cameraLightButton.disabled = true;
	try {
		if (capturedFrame.hidden) {
			if (!cameraPreview.videoWidth || !cameraPreview.videoHeight) throw new Error('The camera has no image yet.');
			capturedFrame.width = cameraPreview.videoWidth;
			capturedFrame.height = cameraPreview.videoHeight;
			capturedFrame.getContext('2d').drawImage(cameraPreview, 0, 0);
			capturedAt = new Date().toISOString();
			capturedFrame.hidden = false;
			document.body.classList.add('review-photo');
			takePhotoButton.textContent = '✓';
			takePhotoButton.setAttribute('aria-label', 'Confirm photo');
			cameraLightButton.title = 'Retake photo';
			cameraLightButton.setAttribute('aria-label', cameraLightButton.title);
			cameraLightButton.removeAttribute('aria-pressed');
			cameraStatus.textContent = '';
			takePhotoButton.disabled = cameraLightButton.disabled = false;
			return;
		}
		cameraStatus.textContent = 'Saving photo…';
		if (!window.opener || window.opener.closed) throw new Error('The application is closed. Open the camera again from the application.');
		if (typeof window.opener.onCameraPhoto !== 'function') throw new Error('The application must provide an onCameraPhoto handler.');
		await window.opener.onCameraPhoto({
			dataUrl: capturedFrame.toDataURL('image/jpeg', 0.95), mimeType: 'image/jpeg', capturedAt
		});
		window.close();
	} catch (error) {
		cameraStatus.textContent = error.message;
		console.error(`[Camera] Capture failed: ${error.name}: ${error.message}`);
		takePhotoButton.disabled = false;
		switchCameraButton.disabled = !capturedFrame.hidden || cameras.length < 2;
		cameraLightButton.disabled = capturedFrame.hidden && cameraStream.getVideoTracks()[0].getCapabilities?.().torch !== true;
	}
});
