(() => {
	const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
	const lines = [];
	let panel;
	let output;
	let frame;
	function displayLogs() {
		frame = 0;
		output.value = lines.join('\n');
	}
	for (const level of mobile ? ['log', 'info', 'debug', 'warn', 'error'] : []) {
			const original = console[level].bind(console);
			console[level] = (...args) => {
				original(...args);
				const message = args.map(value => {
					if (value instanceof Error) return value.stack || value.message;
					if (typeof value !== 'object' || value === null) return String(value);
					try { return JSON.stringify(value); } catch { return String(value); }
				}).join(' ');
				lines.push(`${new Date().toISOString()} [${level}] ${message}`);
				if (lines.length > 300) lines.shift();
				if (panel?.open && !frame) frame = requestAnimationFrame(displayLogs);
			};
	}
	console.info(`[PWA startup] diagnostic=1 | html=${document.documentElement.dataset.loadDiagnostics || 'unmarked'} | controller=${navigator.serviceWorker?.controller?.scriptURL || 'none'} | timeOrigin=${performance.timeOrigin}`);
	window.addEventListener('pageshow', event => {
		console.info(`[PWA pageshow] persisted=${event.persisted} | mapExecutionMark=${performance.getEntriesByName('astra-map-script-start', 'mark').length}`);
		const files = new Set(['mobile-console.js', 'speech-input-5.js', '../service-worker-pwa-ui.js'].map(file => new URL(file, location.href).pathname));
		const resources = performance.getEntriesByType('resource').filter(entry => {
			const url = new URL(entry.name);
			return url.origin === location.origin && files.has(url.pathname);
		});
		for (const entry of [...performance.getEntriesByType('navigation'), ...resources]) {
			const file = entry.entryType === 'navigation' ? entry.name.split(/[?#]/)[0] : entry.name;
			console.info(`[PWA timing] ${file} | type=${entry.type || entry.initiatorType} | deliveryType=${entry.deliveryType ?? 'unsupported'} | workerStart=${entry.workerStart} | status=${entry.responseStatus ?? 'unsupported'} | transferSize=${entry.transferSize} | encodedBodySize=${entry.encodedBodySize} | durationMs=${Math.round(entry.duration)}`);
		}
	});
	document.addEventListener('DOMContentLoaded', () => {
		panel = document.getElementById('debug-settings');
		output = document.getElementById('channel-clock-log');
		if (!mobile) {
			for (const element of panel.querySelectorAll('label[for="channel-clock-log"], #channel-clock-log')) {
				element.hidden = true;
			}
		}
		const worker = navigator.serviceWorker;
		const status = document.getElementById('document-load-status');
		document.getElementById('clear-worker-cache')?.addEventListener('click', async () => {
			try {
				const name = 'pwa:' + encodeURIComponent(location.pathname) + ':files';
				const cleared = await caches.delete(name);
				const message = cleared ? 'Service worker cache cleared.' : 'Service worker cache is already empty.';
				console.info(message);
				trigger_correct(message);
			} catch (error) {
				console.error(`Service worker cache: ${error.message}`);
				trigger_error(error);
			}
		});
		const navigation = performance.getEntriesByType('navigation')[0];
		let replyTimer;
		function requestReport() {
			clearTimeout(replyTimer);
			if (!worker?.controller || navigation?.workerStart === 0) {
				const source = navigation?.deliveryType === 'cache' ? 'loaded from browser cache'
					: navigation?.transferSize > 0 ? 'loaded online' : 'load source unknown';
				const message = `index-5.html ${source}.`;
				if (status) status.textContent = message;
				console.info(`[PWA document] ${message}`);
				return;
			}
			console.info(`[PWA file check] Request sent to ${worker.controller.scriptURL}`);
			worker.controller.postMessage({ type: 'PWA_SCRIPT_CHECK' });
			replyTimer = setTimeout(() => console.warn('[PWA file check] No reply within 3 seconds.'), 3000);
		}
		worker?.addEventListener('message', event => {
			if (event.source !== worker.controller || event.data?.type !== 'PWA_SCRIPT_REPORT') return;
			clearTimeout(replyTimer);
			const report = event.data.report;
			if (report === 'Offline document | saved files' || report === 'Online document | browser handles downloads') {
				const message = report.startsWith('Offline') ? 'index-5.html loaded from offline cache.' : 'index-5.html loaded online.';
				if (status) status.textContent = message;
				console.info(`[PWA document] ${message}`);
			}
			console.info(`[PWA file check] ${event.data.report || 'Worker replied without a script record for this page.'}`);
		});
		worker?.addEventListener('controllerchange', requestReport);
		requestReport();
		panel.addEventListener('toggle', () => {
			if (panel.open) {
				requestReport();
				displayLogs();
			}
			if (panel.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
				panel.animate([{ maxHeight: panel.firstElementChild.offsetHeight + 'px', overflow: 'hidden' },
					{ maxHeight: panel.scrollHeight + 'px', overflow: 'hidden' }], { duration: 180, easing: 'ease-out' });
			}
		});
	});
})();
