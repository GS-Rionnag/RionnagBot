try {
	const appearance = localStorage.getItem('rionnag-appearance');
	if (appearance === 'light' || appearance === 'dark') {
		document.documentElement.dataset.appearance = appearance;
	}
} catch {
	// System colors are the CSS default when browser storage is unavailable.
}
