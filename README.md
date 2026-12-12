# Hikmətin Bərbəri Domino

Azərbaycan 101 dominosu. Onlayn, 2/3/4 nəfərlik (4 nəfərdə 2-2 para), PİN ilə dost masası, yazılı çat və səsli danışıq.

## Qaydalar
- 28 daş, hər kəsə 7 daş. 2 və 3 nəfərdə qalanlar bazardadır.
- Gedişi olmayan bazardan götürür, bazar boşdursa keçir.
- Raund bitir: biri bütün daşlarını qoyanda (domino) və ya heç kim oynaya bilməyəndə (balıq).
- Qalib raundda rəqiblərin əlində qalan daşların xalını alır.
- **Ağ qoşa (0-0) əldə tək qalanda 10 xal sayılır.**
- **101 xala ilk çatan qalib olur.**
- Balıqda ən az xalı olan qalib olur. Bərabərlikdə xal yazılmır.

Qayda sabitləri `game.js`-in yuxarısındadır (`TARGET`, `WHITE_DOUBLE_ALONE`).

## İşə salmaq
```
node server.js        # http://localhost:3000
```
Heç bir paket quraşdırmaq lazım deyil (Node 20+).

## Telefondan oynamaq üçün
Səsli danışıq üçün sayt **https://** ilə açılmalıdır (brauzer başqa cür mikrofona icazə vermir).
Serveri Render, Railway, Fly.io kimi bir yerə yüklə (Start command: `node server.js`), onlar https verir.

## Testlər
```
node test.js    # qaydalar: minlərlə oyun simulyasiyası
node itest.js   # server: masa, çat, səs siqnalı, yenidən qoşulma, tam oyun
```

## Fayllar
- `game.js` oyun qaydaları
- `server.js` masalar, PİN, çat, səs siqnalı
- `index.html` telefon ekranı (oyun və səs)
# domino
