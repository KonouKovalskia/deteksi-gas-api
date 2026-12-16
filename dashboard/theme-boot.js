(function () {
  var day = false;
  var palette = 'segar';
  try {
    day = localStorage.getItem('lpg.theme') === 'day';
    var saved = localStorage.getItem('lpg.palette');
    if (saved === 'senja' || saved === 'samudra' || saved === 'lavender' || saved === 'segar') palette = saved;
  } catch (e) {}
  var root = document.documentElement;
  root.classList.toggle('theme-day', day);
  root.dataset.palette = palette;
  root.style.colorScheme = day ? 'light' : 'dark';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', day ? '#eef2f1' : '#141719');
})();
