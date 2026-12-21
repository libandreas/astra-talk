(function () {
	const greek = document.documentElement.lang === 'el';
	const root = new URL('../', document.currentScript.src).href;
	const home = root + (greek ? 'index-el.html' : '');
	const main = 'https://ceres-assistant.com';
	const spell = 'https://libandreas.github.io/spell-check/';
	const dictate = 'https://libandreas.github.io/astra-dictate/';
	const products = [
		[`${main}/ceres-browser/`, 'Browser &amp; Writing Assistant'],
		[`${main}/ceres-ide/`, 'AI Coding Assistant'],
		[`${main}/luna-crop/`, 'Fast AI Image Editor'],
		[`${main}/whirlpool/${greek ? 'index-el.php' : ''}`, 'Document Semantic Search'],
		[spell + (greek ? 'index-el.html' : ''), 'Spell Check &amp; Translate'],
		[home, 'Instant Push-to-Talk'],
		[dictate, 'Dictate from Mobile']
	];
	const policies = [
		[`${main}/web/privacy-policy.php`, 'Ceres'],
		[`${main}/web/privacy-policy-luna.php`, 'Luna'],
		[`${main}/web/privacy-policy-whirlpool.php`, 'Whirlpool'],
		[`${spell}web/privacy-policy.html`, 'Spell Machine'],
		[`${root}web/privacy-policy.html`, 'Astra Talk'],
		[`${dictate}web/privacy-policy.html`, 'Astra Dictate']
	];
	const productsLabel = greek ? 'Προϊόντα' : 'Products';
	const login = greek ? 'Σύνδεση' : 'Login';
	document.querySelector('.top-nav').innerHTML = `
		<div class="nav-content">
			<div class="nav-left">
				<a href="${home}" class="nav-logo"><img src="${root}favicon-5.webp" alt="Astra Talk" class="hero-logo-small"></a>
			</div>
			<div class="nav-right">
				<a href="${home}" class="nav-link">${greek ? 'Αρχική' : 'Home'}</a>
				<a href="#products" class="nav-link dropdown-trigger" aria-haspopup="true" aria-expanded="false">${productsLabel} &#9662;</a>
				<div class="dropdown-menu">
					${products.map(([url, name]) => `<a href="${url}"><strong>${name}</strong></a>`).join('')}
				</div>
				<a href="${main}/web/pricing.php" class="nav-link">${greek ? 'Τιμές' : 'Pricing'}</a>
				<a href="${main}/web/troubleshoot.php" class="nav-link">${greek ? 'Βοήθεια' : 'Help'}</a>
				<a href="${main}/web/login.php" class="nav-link muted-auth">${login}</a>
			</div>
		</div>`;
	document.querySelector('body > footer').innerHTML = `
		<div class="footer-content">
			<div class="footer-section">
				<div class="footer-logo">
					<span class="star-emoji"><img style="width:32px;top:6px;position:relative;" src="${root}favicon-5.webp" alt=""></span>&nbsp;&nbsp;Astra Talk
				</div>
				<p class="footer-tagline">${greek ? 'Δημιουργούμε λογισμικό που σας βοηθά να κάνετε τη δουλειά σας πιο εύκολα.' : 'We build software that makes everyday tasks easier.'}</p>
			</div>
			<div class="footer-section" id="products">
				<h4>${productsLabel}</h4>
				${products.map(([url, name]) => `<a href="${url}">${name}</a>`).join('')}
			</div>
			<div class="footer-section">
				<h4>${greek ? 'Νομικές πληροφορίες' : 'Legal'}</h4>
				${policies.map(([url, name]) => `<a href="${url}">${greek ? 'Πολιτική απορρήτου ' + name : name + ' privacy policy'}</a>`).join('')}
				<a target="_blank" rel="noopener" href="${root}LICENSE.html">${greek ? 'Όροι χρήσης' : 'Terms of use'}</a>
			</div>
			<div class="footer-section">
				<h4>${greek ? 'Υποστήριξη' : 'Support'}</h4>
				<a href="${main}/web/account.php">${greek ? 'Λογαριασμός' : 'Account'}</a>
				<a href="${main}/web/register.php" class="muted-auth">${greek ? 'Εγγραφή' : 'Register'}</a>
				<a href="${main}/web/login.php" class="muted-auth">${login}</a>
				<a href="${main}/web/troubleshoot.php">${greek ? 'Αντιμετώπιση προβλημάτων' : 'Troubleshoot'}</a>
				<a href="${main}/web/contact.php">${greek ? 'Επικοινωνία / αναφορά προβλήματος' : 'Contact us / bug report'}</a>
			</div>
			<div class="footer-section">
				<h4>${greek ? 'Νέα' : 'News'}</h4>
				<a class="pricing-cta" href="${main}/posts/" style="display:inline-flex;padding:0.55rem 1rem;font-size:0.85rem;color:#fff;">${greek ? 'Όλα τα νέα' : 'View all'}</a>
			</div>
		</div>
		<div class="footer-bottom">
			<p>&copy; 2026 Andreas Express. ${greek ? 'Με επιφύλαξη παντός δικαιώματος.' : 'All rights reserved.'}</p>
			<div class="social-links" style="display:flex;align-items:center;gap:0.75rem;">
				<span title="YouTube"><img src="https://www.google.com/s2/favicons?domain=youtube.com&sz=64" alt="YouTube" style="width:20px;height:20px;display:block;"></span>
				<a href="https://www.linkedin.com/in/andreas-voukelatos-678758120/" target="_blank" rel="noopener noreferrer" title="LinkedIn"><img src="https://www.google.com/s2/favicons?domain=linkedin.com&sz=64" alt="LinkedIn" style="width:20px;height:20px;display:block;"></a>
				<a href="https://github.com/libandreas" target="_blank" rel="noopener noreferrer" title="GitHub"><img src="https://www.google.com/s2/favicons?domain=github.com&sz=64" alt="GitHub" style="width:20px;height:20px;display:block;"></a>
			</div>
		</div>`;

	var trigger = document.querySelector('.dropdown-trigger');
	var menu = document.querySelector('.dropdown-menu');

	if (!trigger || !menu) {
		return;
	}

	trigger.addEventListener('click', function (event) {
		event.preventDefault();
		var isOpen = trigger.classList.toggle('active');
		trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
	});

	document.addEventListener('click', function (event) {
		if (trigger.contains(event.target) || menu.contains(event.target)) {
			return;
		}

		trigger.classList.remove('active');
		trigger.setAttribute('aria-expanded', 'false');
	});
})();
