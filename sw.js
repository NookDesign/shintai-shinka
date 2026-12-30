// 自己投資 Service Worker — ネットワーク優先（更新を即反映）、オフライン時はキャッシュ
const CACHE = 'shintai-shinka-v0.35.1';
const SHELL = ['./', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/autoUpdate.js', './js/db.js', './js/util.js', './js/data.js', './js/charts.js', './js/forms.js',
  './js/views/home.js', './js/views/body.js', './js/views/training.js', './js/views/analysis.js', './js/views/settings.js', './js/views/meals.js', './js/views/recovery.js', './js/trainer.js', './js/quickSupp.js', './js/plan.js', './js/trainingEvidence.js', './js/views/trainingStats.js', './js/soremap.js', './js/todayMenu.js', './js/muscleIcon.js', './js/formDraft.js', './js/trainerUI.js', './js/roadmap.js', './js/views/roadmap.js', './js/views/figure.js', './js/views/photos.js', './js/views/calendar.js', './js/views/coach.js', './js/coachChat.js', './js/coachFaq.js', './js/coachFaqUser.js', './js/chatRecords.js', './js/views/achievements.js', './js/life.js', './js/views/schedule.js', './js/coachAdvisor.js', './js/rebuild.js', './js/homeLayout.js', './js/views/progressTabs.js', './js/lifeDesign.js', './js/lifeSeed.js', './js/views/lifeDesign.js', './js/money.js', './js/views/money.js', './js/views/time.js', './js/views/homeOverview.js', './js/bizData.js', './js/views/biz.js', './js/views/lifeMgmt.js', './js/cashflowPlan.js', './js/books.js', './js/views/books.js', './js/bookParse.js', './js/bookTts.js', './js/bookPlayer.js', './js/audible.js', './js/views/audible.js', './js/mercari.js', './js/views/mercari.js', './js/calendarSync.js', './js/agenda.js', './js/views/calSync.js', './js/sync.js', './js/views/sync.js', './js/learn.js', './js/learnViz.js', './js/views/learn.js', './js/albumLayout.js', './js/albumDraw.js', './js/albumStore.js', './js/albumSimilar.js', './js/albumExport.js', './js/views/album.js', './js/views/albumEdit.js', './css/album.css', './css/albumEdit.css', './learn/lessons.json', './learn/daily.json',
  './images/roadmap/p1.jpg', './images/roadmap/p2.jpg', './images/roadmap/p3.jpg', './images/roadmap/p4.jpg', './images/roadmap/p5.jpg',
  './version.json', './icons/icon-192-v2.png', './icons/apple-touch-icon-v2.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => { const copy = res.clone(); if (res.ok) caches.open(CACHE).then((c) => c.put(req, copy)); return res; })
    .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});
