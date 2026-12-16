(function () {
  var day = false;
  try {
    day = localStorage.getItem('lpg.theme') === 'day';
  } catch (e) {}
  var root = document.documentElement;
  root.classList.toggle('theme-day', day);
  root.style.colorScheme = day ? 'light' : 'dark';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', day ? '#eef2f1' : '#141719');
})();
