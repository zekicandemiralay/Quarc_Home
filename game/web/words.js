// The app's words, for the page and for the program behind it. The code says
// everything in English; here is what it is in Turkish, which is what the app
// speaks unless told otherwise. `{x}` stands for a value, and what follows a `|`
// only tells two uses of the same English word apart.
export const LANGUAGES = { tr: 'Türkçe', en: 'English' };

const TR = {
  // On every screen
  Pause: 'Duraklat', Stop: 'Durdur', 'Go home': 'Eve dön', 'Find it': 'Bul',
  Clean: 'Temizle', Map: 'Harita', Drive: 'Sür', More: 'Diğer', Plan: 'Plan', '3D': '3D', Controls: 'Kumanda',
  Connecting: 'Bağlanıyor', 'Map of the home': 'Evin haritası', 'The home in 3D': 'Evin 3D görünümü', 'Start again': 'Baştan başla',
  'There is no map of your home yet.': 'Evinizin haritası henüz yok.', 'Map my home': 'Evimin haritasını çıkar',
  'show all': 'tümünü göster', 'follow robot': 'robotu izle', 'behind robot': 'robotun arkası', 'turn freely': 'serbest bakış', 'from above': 'yukarıdan',
  Close: 'Kapat', 'on|switch': 'açık', 'off|switch': 'kapalı', 'No, go back': 'Hayır, geri dön',

  // What it is doing
  cleaning: 'temizliyor', ready: 'hazır', paused: 'duraklatıldı', error: 'hata', 'going home': 'eve dönüyor', 'on the dock': 'istasyonda', mopping: 'paspas yapıyor',
  '...': '...', Mapping: 'Harita çıkarıyor', 'Battery {n}': 'Pil {n}', 'Battery {n}, charging': 'Pil {n}, şarj oluyor',
  '{n} s': '{n} sn', '{n} min': '{n} dk',
  'It stands nose-in at its dock:': 'Burnu istasyona dönük:', 'pull back first.': 'önce geri çekin.',
  'Steering is off while it maps.': 'Harita çıkarırken sürülemez.',
  'Not connected': 'Bağlantı yok', 'Scan the code on the computer again: More, Open on a phone.': 'Bilgisayardaki kodu yeniden okutun: Diğer, Telefonda aç.',
  'Is the computer awake, and the app running on it?': 'Bilgisayar açık mı, uygulama çalışıyor mu?',
  'the computer does not answer': 'bilgisayar cevap vermiyor',
  'Go on': 'Devam et', mapped: 'haritada', cleaned: 'temizlendi', everything: 'tüm ev', 'the spot': 'bu nokta', Steer: 'Sür',
  driven: 'yol gidildi', wiped: 'silindi',

  // Cleaning
  Everything: 'Tüm ev', Rooms: 'Odalar', 'An area': 'Bir alan', 'One spot': 'Bir nokta',
  Silent: 'Sessiz', Basic: 'Standart', Strong: 'Güçlü', Max: 'Turbo', Low: 'Az', Medium: 'Orta', High: 'Çok', Once: 'Bir kez', Twice: 'İki kez', '3 times': 'Üç kez',
  Suction: 'Emiş gücü', Water: 'Su', 'Water, for mopping': 'Paspas suyu', 'How often': 'Kaç kez',
  'not cleaned yet': 'henüz temizlenmedi', 'cleaned today': 'bugün temizlendi', 'cleaned yesterday': 'dün temizlendi', 'cleaned {n} days ago': '{n} gün önce temizlendi',
  '{first}, then {last}': '{first}, sonra {last}',
  'Rooms come with a map of your home.': 'Odalar, evinizin haritasıyla birlikte gelir.', 'Tap rooms in the order they should be cleaned.': 'Odalara, temizlenmesini istediğiniz sırayla dokunun.',
  "The whole home, in the robot's own order.": 'Tüm ev, robotun kendi sırasıyla.',
  'Draw a box on the map.': 'Haritaya bir kutu çizin.', '{areas}, {size} m². Draw more if you like.': '{areas}, {size} m². İsterseniz başka alan da çizin.',
  'Clear|areas': 'Sil', 'A square of 1.2 m around that spot.': 'O noktanın çevresinde 1,2 metrelik bir kare.', 'Tap the map where it should clean.': 'Haritada temizlenecek yere dokunun.',
  'Tap the rooms to clean first.': 'Önce temizlenecek odalara dokunun.', 'Draw an area on the map first.': 'Önce haritaya bir alan çizin.',
  '{part} is at {n}.': '{part}: {n} kaldı.', 'Replace it soon': 'Yakında değiştirin', '{part} is at {n}: replace it soon.': '{part}: {n} kaldı, yakında değiştirin.',
  'End the mapping?': 'Harita çıkarma bitsin mi?', 'End it anyway': 'Yine de bitir', 'End it': 'Bitir',
  'What it has seen so far becomes a map. What it has not reached yet is missing there.': 'Şimdiye kadar gördükleri harita olur. Henüz gitmediği yerler haritada eksik kalır.',
  'The robot only keeps a map from a run it finishes by itself. If you end it now, the app keeps what was seen, but the robot will not have the map.': 'Robot yalnızca kendi bitirdiği turun haritasını saklar. Şimdi bitirirseniz uygulama görüleni saklar, ama robotta harita olmaz.',

  // The map
  'Settings of {room}': '{room} ayarları',
  'Tap a room to name it and set how it is cleaned.': 'Ad vermek ve nasıl temizleneceğini seçmek için bir odaya dokunun.',
  'Draw a line across a room to cut it in two.': 'Bir odayı ikiye bölmek için içinden bir çizgi çekin.', 'Tap two rooms on the map.': 'Haritada iki odaya dokunun.',
  'Brush over floor to give it to a room.': 'Bir odaya katmak istediğiniz zemini boyayın.', 'Draw a box the robot must stay out of.': 'Robotun girmemesi gereken yere bir kutu çizin.',
  'Draw a box it must not mop.': 'Paspaslanmaması gereken yere bir kutu çizin.', 'Draw a line it must not cross.': 'Geçmemesi gereken yere bir çizgi çekin.',
  'Draw a line across a doorway. Tap the door later to open or close it.': 'Kapı aralığına bir çizgi çekin. Açmak ya da kapatmak için sonra kapıya dokunun.',
  'Choose a piece, tap the map to put it there, drag to move it.': 'Bir eşya seçin, koymak için haritaya dokunun, taşımak için sürükleyin.', 'Tap a zone, line, door or piece to take it away.': 'Kaldırmak için bir bölgeye, çizgiye, kapıya ya da eşyaya dokunun.',
  'The robot is mapping. The floor appears as it drives.': 'Robot harita çıkarıyor. Zemin, o ilerledikçe görünür.',
  'One run through the flat makes the map. The app finds the rooms in it; you name them, and add doors and furniture.': 'Harita için evde bir tur yeter. Uygulama odaları bulur; siz ad verir, kapıları ve eşyaları eklersiniz.',
  'Other ways to get a map': 'Harita almanın başka yolları', 'From a file, or from what the robot sees now': 'Bir dosyadan ya da robotun şu an gördüğünden',
  'A new room': 'Yeni bir oda', 'Join them': 'Birleştir', 'Join {a} and {b}': '{a} ile {b} birleşsin', Undo: 'Geri al', 'This map…': 'Bu harita…',
  'Mapping now: changes are for the saved map.': 'Şu an harita çıkarılıyor: değişiklikler kayıtlı haritaya yapılır.',
  Cut: 'Böl', Join: 'Birleştir', Brush: 'Boya', 'Find again': 'Yeniden bul', 'Fewer rooms': 'Daha az oda', 'More rooms': 'Daha çok oda',
  'Keep out': 'Girmesin', 'No-go': 'Yasak', 'No mop': 'Paspassız', Line: 'Çizgi', Things: 'Eşyalar', Door: 'Kapı', Furniture: 'Mobilya', 'Take away': 'Kaldır',
  'There are {rooms} now. Undo brings the old ones back.': 'Şimdi {rooms} var. “Geri al” eskileri getirir.',
  'Its name': 'Adı', Name: 'Ad', 'How to clean it': 'Nasıl temizlensin', 'Its floor': 'Zemini', 'Clean this room now': 'Bu odayı şimdi temizle',
  'A line not to cross': 'Geçilmeyecek çizgi', 'No-go area': 'Yasak bölge', 'No-mop area': 'Paspassız bölge',
  'It is open again': 'Kapı yine açık', 'It is closed': 'Kapı kapalı', 'Rooms behind a closed door are left out when cleaning.': 'Kapalı kapının ardındaki odalar temizlikte atlanır.',
  Turn: 'Döndür', Larger: 'Büyüt', Smaller: 'Küçült', 'Take it away': 'Kaldır',
  'Get a map': 'Harita al', 'Bring it up to date': 'Güncelle', 'Add what the robot sees now': 'Robotun şu an gördüğünü ekle', 'For moved furniture and new corners. Rooms and zones stay': 'Yeri değişen eşyalar ve yeni köşeler için. Odalar ve bölgeler kalır',
  'Earlier versions': 'Eski sürümler', 'One is kept at every change': 'Her değişiklikte biri saklanır', 'Send no-go areas to the robot': 'Yasak bölgeleri robota gönder', 'With the lines and closed doors': 'Çizgiler ve kapalı kapılarla birlikte',
  'More maps': 'Başka haritalar', 'Map again': 'Yeniden harita çıkar', 'Makes a new map, this one stays': 'Yeni bir harita yapar, bu kalır', 'Make a copy': 'Kopyasını yap', 'Save to a file': 'Dosyaya kaydet', 'Saved.': 'Kaydedildi.', 'The file could not be saved. Try again.': 'Dosya kaydedilemedi. Yeniden deneyin.',
  'Open a saved file': 'Kayıtlı dosyayı aç', 'Make a map from what the robot sees now': 'Robotun şu an gördüğünden harita yap', 'Delete this map': 'Bu haritayı sil',
  'Add what the robot sees?': 'Robotun gördüğü eklensin mi?', 'The newest map from the robot is laid over this one. What it saw now wins; the rest, your rooms and your zones stay.': 'Robotun en yeni haritası bunun üzerine konur. Yeni gördüğü geçerli olur; gerisi, odalarınız ve bölgeleriniz kalır.', 'Add it': 'Ekle',
  'Delete this map?': 'Bu harita silinsin mi?', '“{map}” moves to the bin folder on the computer.': '“{map}” bilgisayardaki çöp klasörüne taşınır.', 'Delete it': 'Sil',
  'A copy is in the list of maps.': 'Kopyası harita listesinde.', 'Sent: no-go areas, lines and closed doors.': 'Gönderildi: yasak bölgeler, çizgiler ve kapalı kapılar.', 'Map opened.': 'Harita açıldı.',
  'Bring back': 'Geri getir', 'None yet. One is kept at every change.': 'Henüz yok. Her değişiklikte biri saklanır.',
  sofa: 'koltuk', bed: 'yatak', table: 'masa', chair: 'sandalye', cabinet: 'dolap', desk: 'çalışma masası', plant: 'bitki', rug: 'halı', stove: 'ocak', box: 'kutu',
  Oak: 'Meşe', 'Pale wood': 'Açık ahşap', 'Dark wood': 'Koyu ahşap', Herringbone: 'Balıksırtı', 'Light tiles': 'Açık fayans', 'Brown tiles': 'Kahve fayans', Carpet: 'Halı', Plain: 'Düz', Decking: 'Teras ahşabı',
  'Living room': 'Salon', Bedroom: 'Yatak odası', Kitchen: 'Mutfak', Bathroom: 'Banyo', Hall: 'Koridor', Office: 'Çalışma odası', 'Dining room': 'Yemek odası', Storage: 'Kiler', Balcony: 'Balkon',

  // Driving
  'Wheels only': 'Sadece sür', 'Cleaning|drive': 'Süpürerek', Slow: 'Yavaş', Normal: 'Normal', Fast: 'Hızlı',
  'Pull the robot in the yellow hollow the way it should go, or use the arrow keys, W A S D or a gamepad. The space bar pauses.': 'Sarı yuvadaki robotu gitmesini istediğiniz yöne çekin; ok tuşları, W A S D ya da oyun kolu da olur. Boşluk tuşu duraklatır.',
  '“Wheels only” leaves tracks in the dust, “Cleaning” wipes it. The robot says where it is only now and then; in between, the picture is a guess.': '“Sadece sür” tozda iz bırakır, “Süpürerek” tozu alır. Robot yerini arada bir bildirir; aradaki görüntü tahmindir.',
  '3D does not work on this device: {why}': '3D bu cihazda çalışmıyor: {why}',

  // Mapping
  'It drives through the home without cleaning, for up to 35 minutes, and nudges walls and furniture to find out where they are. The app then finds the rooms, and you correct them.': 'Evi temizlik yapmadan dolaşır; en çok 35 dakika sürer. Duvarların ve eşyaların yerini onlara hafifçe dokunarak bulur. Uygulama sonra odaları bulur, siz düzeltirsiniz.',
  'First, by hand': 'Önce elle', 'Open the doors of every room': 'Bütün odaların kapılarını açın', 'Pick up cables, socks and small things': 'Kabloları, çorapları ve küçük eşyaları toplayın',
  'Leave the lights on: it finds its way with a camera': 'Işıkları açık bırakın: yolunu kamerayla buluyor', 'Do not move the dock or lift the robot on the way': 'Tur sırasında istasyonu oynatmayın, robotu kaldırmayın',
  'Close off stairs, and low places it could get stuck in, such as under a bed': 'Merdivenleri ve sıkışabileceği alçak yerleri (örneğin yatak altını) kapatın',
  'The robot': 'Robot', 'Put these right': 'Bunları düzelt', 'Clean quietly on the way': 'Giderken sessizce temizlesin', 'Takes about three times as long, but gets into every corner': 'Aşağı yukarı üç kat uzun sürer ama her köşeye girer',
  'Starting…': 'Başlıyor…', 'Start mapping': 'Harita çıkarmaya başla', 'Mapping. Let it finish by itself.': 'Harita çıkarılıyor. Kendi bitirsin.',
  'Battery at {n}% (80% or more)': 'Pil %{n} (en az %80)', 'Standing on its dock': 'İstasyonunda duruyor', 'Not on its dock: send it home first': 'İstasyonunda değil: önce eve gönderin',
  'Not busy with something else': 'Başka bir iş yapmıyor', 'Busy with something else: stop it first': 'Başka bir iş yapıyor: önce durdurun', 'No faults': 'Arıza yok', 'Fix first: {fault}': 'Önce şunu giderin: {fault}',
  'Set to keep its map': 'Haritasını saklayacak', 'Not set to keep its map': 'Haritasını saklamayacak', 'Goes on after charging': 'Şarjdan sonra devam edecek', 'Would not go on after charging': 'Şarjdan sonra devam etmeyecek',
  'Do not disturb is not on now': 'Rahatsız etme şu an kapalı', 'Do not disturb is on now ({from}–{to})': 'Rahatsız etme şu an açık ({from}–{to})',
  'Water box and mop taken off': 'Su haznesi ve paspas çıkarılmış', 'Water box is on: take it off, and the mop': 'Su haznesi takılı: onu ve paspası çıkarın',

  // In the Android app
  'Connect to another computer': 'Başka bir bilgisayara bağlan', 'Scan its code': 'Kodunu okutun',
  'Change how the app connects': 'Bağlantı biçimini değiştir', 'A computer, or another account': 'Bir bilgisayar ya da başka bir hesap',

  // On the phone that runs the app by itself
  'Close the app and open it again.': 'Uygulamayı kapatıp yeniden açın.', 'the app on this phone does not answer': 'bu telefondaki uygulama cevap vermiyor',
  '“{map}” moves to the bin folder on this phone.': '“{map}” bu telefondaki çöp klasörüne taşınır.', 'Stops it on this phone': 'Bu telefonda durdurur',
  'Works only while the phone is switched on and on the Wi-Fi at home.': 'Yalnızca telefon açıkken ve evdeki Wi-Fi ağındayken çalışır.',
  'The maps in this app are separate and stay on this phone.': 'Bu uygulamadaki haritalar ayrıdır ve bu telefonda kalır.',
  'The clean planned for {time} was missed: the phone was not ready.': '{time} temizliği kaçırıldı: telefon hazır değildi.',
  'the robot does not answer: is this phone on the Wi-Fi at home?': 'robot cevap vermiyor: bu telefon evdeki Wi-Fi ağında mı?',

  // Settings and care
  Times: 'Zamanlar', 'Clean by itself on set days': 'Belirli günlerde kendi temizlesin', 'Past runs': 'Geçmiş turlar', 'And the maps they made': 'Ve çıkardıkları haritalar',
  'Brushes and filter': 'Fırçalar ve filtre', 'How worn they are': 'Ne kadar yıprandıkları', 'Robot settings': 'Robot ayarları', 'Voice, quiet hours, carpets': 'Ses, sessiz saatler, halılar',
  "The robot's own map": 'Robotun kendi haritası', 'What it has saved for itself': 'Kendisi için sakladığı', 'Open on a phone': 'Telefonda aç', 'Scan a code': 'Kod okutun',
  Language: 'Dil', 'Close the app': 'Uygulamayı kapat', 'Stops the program on the computer': 'Bilgisayardaki programı durdurur', 'Close the app?': 'Uygulama kapansın mı?',
  'The robot stays where it is. It will not clean at set times until the app is started again.': 'Robot olduğu yerde kalır. Uygulama yeniden açılana kadar zamanı gelince temizlemez.', 'Close it': 'Kapat',
  'The app has stopped. You can close this page.': 'Uygulama durdu. Bu sayfayı kapatabilirsiniz.',
  'Quiet hours': 'Sessiz saatler', 'Do not disturb': 'Rahatsız etme', 'No voice, and no cleaning by its own plans': 'Ses yok, kendi planıyla temizlik yok', 'From|time': 'Başlangıç', 'To|time': 'bitiş',
  'These are your own times.': 'Bunlar sizin saatinize göre.', "These are your own times. The robot's clock runs {n} hours ahead, and the app allows for that.": 'Bunlar sizin saatinize göre. Robotun saati {n} saat ileride; uygulama bunu hesaba katar.',
  "These are your own times. The robot's clock runs {n} hours behind, and the app allows for that.": 'Bunlar sizin saatinize göre. Robotun saati {n} saat geride; uygulama bunu hesaba katar.',
  Voice: 'Ses', Muted: 'Kapalı', 'Voice volume': 'Ses düzeyi', 'Cleaning|settings': 'Temizlik', 'Stronger on carpet': 'Halıda daha güçlü', 'Go on after charging': 'Şarjdan sonra devam et', 'When the battery does not last for all of it': 'Pil hepsine yetmediğinde',
  'Keep a map in the robot': 'Robotta harita sakla', 'Needed for areas and no-go zones': 'Alanlar ve yasak bölgeler için gerekli', 'So far it has cleaned {area} m² in {n} runs.': 'Bugüne kadar {n} turda {area} m² temizledi.',
  'Main brush': 'Ana fırça', 'Side brush': 'Yan fırça', Filter: 'Filtre', '{n} left': '{n} kaldı', '{n} left, for {hours} hours': '{n} kaldı, {hours} saat yeter', 'It is new': 'Yenilendi',
  'Empty the dust box after each clean, wipe the camera now and then, and cut hair off the brushes.': 'Her temizlikten sonra toz haznesini boşaltın, arada bir kamerayı silin, fırçalara dolanan saçları kesin.',
  'Is it new?': 'Yenisi takıldı mı?', 'The counter starts again at 100 %.': 'Sayaç yeniden %100’den başlar.', 'Yes, it is new': 'Evet, yenisi takıldı',
  'Started at the robot': 'Robottan başlatıldı', 'Mapping|run': 'Harita çıkarma', 'Driving|run': 'Elle sürüş', '{area} m² seen in {time}': '{time} içinde {area} m² görüldü', '{area} m² in {time}': '{time} içinde {area} m²',
  'ended early': 'erken bitti', 'not saved by the robot': 'robot saklamadı', 'Make a map': 'Harita yap', Finished: 'Tamamlandı', 'Ended early': 'Erken bitti',
  'Seen by this app': 'Bu uygulamanın gördükleri', 'Nothing yet.': 'Henüz bir şey yok.', 'Kept in your Xiaomi account': 'Xiaomi hesabınızda duranlar', 'Nothing there.': 'Orada bir şey yok.',
  'Map made from that run.': 'O turdan harita yapıldı.', 'Fetching that run…': 'O tur getiriliyor…',
  Sun: 'Paz', Mon: 'Pzt', Tue: 'Sal', Wed: 'Çar', Thu: 'Per', Fri: 'Cum', Sat: 'Cmt', 'Every day': 'Her gün', Never: 'Hiç', 'a room': 'bir oda', Remove: 'Kaldır',
  'It does not clean by itself yet.': 'Henüz kendi kendine temizlemiyor.', 'Add a time': 'Zaman ekle', 'At|time': 'Saat', 'Cleans everything. To clean some rooms only, choose them under Clean first.': 'Tüm evi temizler. Yalnızca bazı odalar için önce “Temizle” bölümünde onları seçin.', Add: 'Ekle',
  'Works only while the app is open on the computer, and the computer is awake.': 'Yalnızca bilgisayar uyanıkken ve uygulama açıkken çalışır.',
  'Asking…': 'Soruluyor…', 'No account is connected, so this cannot be checked.': 'Bağlı bir hesap yok, bu yüzden bakılamıyor.',
  'The robot has saved a map. It uses it to clean areas and to keep out of no-go zones.': 'Robot bir harita saklamış. Alanları temizlemek ve yasak bölgelere girmemek için onu kullanır.',
  'The robot has not saved a map yet. It does that after a run it finishes by itself.': 'Robot henüz harita saklamadı. Bunu, kendi bitirdiği bir turdan sonra yapar.',
  'The maps in this app are separate and stay on this computer.': 'Bu uygulamadaki haritalar ayrıdır ve bu bilgisayarda kalır.', 'Send my no-go areas and lines to it': 'Yasak bölgelerimi ve çizgilerimi gönder', "Delete the robot's map": 'Robotun haritasını sil',
  "Delete the robot's map?": 'Robotun haritası silinsin mi?', 'The robot forgets the home and has to map it again. The maps in this app stay.': 'Robot evi unutur ve haritasını yeniden çıkarması gerekir. Bu uygulamadaki haritalar kalır.', "The robot's map was deleted.": 'Robotun haritası silindi.',
  "Point the phone's camera at the code. The phone has to be on the same Wi-Fi.": 'Telefonun kamerasını koda tutun. Telefon aynı Wi-Fi ağında olmalı.', 'To keep it as an app on an iPhone, press Share, then Add to Home Screen.': 'iPhone’da uygulama gibi kalsın diye Paylaş’a, sonra Ana Ekrana Ekle’ye basın.',

  // What the robot and the program say
  'a wheel is off the ground': 'bir tekerleği havada', 'a cliff sensor is dirty or it is at a drop': 'düşme sensörü kirli ya da bir basamağın kenarında', 'the bumper is stuck': 'tamponu takılı kalmış', 'the bumper keeps hitting': 'tamponu sürekli çarpıyor',
  'it keeps losing the floor': 'zemini algılayamıyor', 'the dust box is missing': 'toz haznesi takılı değil', 'the box is missing': 'hazne takılı değil', 'the water tank is empty': 'su haznesi boş', 'the dust box is full': 'toz haznesi dolu',
  'the main brush is stuck': 'ana fırça sıkışmış', 'the side brush is stuck': 'yan fırça sıkışmış', 'the fan has a fault': 'fanı arızalı', 'the left wheel is stuck': 'sol tekerlek sıkışmış', 'the right wheel is stuck': 'sağ tekerlek sıkışmış',
  'it cannot turn': 'dönemiyor', 'it cannot drive forward': 'ileri gidemiyor', 'it cannot find the dock': 'istasyonu bulamıyor', 'the battery is low': 'pili zayıf', 'charging failed': 'şarj olamadı', 'the camera is covered': 'kamerası kapanmış',
  'it cannot move': 'hareket edemiyor', 'the battery has a fault': 'pili arızalı', 'the camera has a fault': 'kamerası arızalı', 'it is blocked': 'önü kapalı', 'the filter is blocked': 'filtresi tıkalı', 'an edge sensor has a fault': 'kenar sensörü arızalı',
  'it is in a no-go area': 'yasak bölgede', 'it cannot find a way': 'yol bulamıyor', 'it is stuck': 'sıkıştı', 'the floor is slippery': 'zemin kaygan', 'a problem': 'bir sorun var', '{what} (code {code})': '{what} (kod {code})',
  'the robot does not answer': 'robot cevap vermiyor', 'the robot refused (code {code})': 'robot kabul etmedi (kod {code})', 'the robot says: {what}': 'robot diyor ki: {what}',
  'The robot took the order but has not started. If it has no saved map, it cannot clean rooms or areas yet.': 'Robot emri aldı ama başlamadı. Kayıtlı haritası yoksa henüz oda ya da alan temizleyemez.',
  'Could not finish the record of the run: {why}': 'Turun kaydı tamamlanamadı: {why}', 'New map "{map}": {area} m², {n} rooms. Check the rooms in the Map tab.': 'Yeni harita “{map}”: {area} m², {n} oda. Odaları Harita bölümünde kontrol edin.',
  'The run was interrupted.': 'Tur yarıda kesildi.', 'The robot saved its map too.': 'Robot da haritasını sakladı.', 'The robot did NOT save a map of its own.': 'Robot kendi haritasını SAKLAMADI.',
  'The robot does not know the way yet': 'Robot henüz yolu bilmiyor',
  'This app knows your rooms, but the robot has no map of its own. Sent to a single room, it turns back at once.': 'Bu uygulama odalarınızı biliyor, ama robotun kendi haritası yok. Tek bir odaya gönderilince hemen geri dönüyor.',
  'It saves a map after one whole cleaning that it finishes by itself. After that, single rooms and areas work, and Xiaomi Home shows the map too.': 'Kendi bitirdiği bir tüm ev temizliğinden sonra harita saklar. Ondan sonra tek tek odalar ve alanlar çalışır, haritayı Xiaomi Home da gösterir.',
  'So that it gets to the end': 'Sonuna kadar gidebilmesi için', 'Clean everything now': 'Şimdi tüm evi temizle',
  'By day, or with the lights on in every room: it finds its way with a camera': 'Gündüz ya da her odada ışık açıkken: yolunu kamerayla bulur',
  'Close off places it gets stuck in, such as under a low bed': 'Alçak yatağın altı gibi sıkıştığı yerleri kapatın',
  'Do not stop it or lift it. If the battery runs low, it charges and goes on by itself': 'Durdurmayın, yerden kaldırmayın. Pili azalırsa şarj olup kendisi devam eder',
  'the robot has no map of its own yet, and does not know the way to single rooms or areas. It saves one after a whole cleaning that it finishes by itself': 'robotun henüz kendi haritası yok, tek tek odalara ve alanlara giden yolu bilmiyor. Kendi bitirdiği bir tüm ev temizliğinden sonra harita saklar',
  'The robot turned back: it has no map of its own yet, so it does not know the way to single rooms or areas. It saves one after a whole cleaning that it finishes by itself.': 'Robot geri döndü: henüz kendi haritası yok, tek tek odalara ve alanlara giden yolu bilmiyor. Kendi bitirdiği bir tüm ev temizliğinden sonra harita saklar.',
  'The robot turned back: it found no way there. Is a door shut, or is something in the way?': 'Robot geri döndü: oraya yol bulamadı. Kapı mı kapalı, yolda bir şey mi var?',
  'The robot has now saved a map of its own: single rooms and areas work, and Xiaomi Home shows that map too.': 'Robot artık kendi haritasını sakladı: tek tek odalar ve alanlar çalışır, bu haritayı Xiaomi Home da gösterir.',
  'The robot saved no map of its own, so single rooms still do not work. It saves one only when it finishes and gets back to its dock by itself.': 'Robot kendi haritasını saklamadı, tek tek odalar hâlâ çalışmaz. Ancak işini bitirip istasyonuna kendisi dönünce saklar.',
  'The robot lost its place on the way: what it drew after that was left out.': 'Robot yolda yerini şaşırdı: ondan sonra çizdikleri haritaya katılmadı.',
  'Map "{map}" now counts this cleaning too.': '“{map}” haritasına bu temizlik de eklendi.',
  'This cleaning did not fit the map "{map}", so the map was left as it is.': 'Bu temizlik “{map}” haritasına uymadı, harita olduğu gibi bırakıldı.',
  'Battery at {n}%: sending it home.': 'Pil %{n}: eve gönderiliyor.',
  'Run ended early: {area} m² cleaned.': 'Tur erken bitti: {area} m² temizlendi.', 'Run finished: {area} m² cleaned.': 'Tur bitti: {area} m² temizlendi.',
  'nothing to clean there': 'orada temizlenecek yer yok', 'that is too much for one run: choose fewer rooms': 'tek seferde bu kadarı fazla: daha az oda seçin',
  'the robot is mapping: let it finish, or end that first': 'robot harita çıkarıyor: bitirmesini bekleyin ya da önce onu durdurun',
  '{rooms}: behind a closed door': '{rooms}: kapısı kapalı', 'Leaving out {rooms}: behind a closed door.': '{rooms} atlanıyor: kapısı kapalı.',
  'its voice is muted, so you would hear nothing. Turn it up under More, Robot settings': 'sesi kapalı, bir şey duyamazsınız. Diğer, Robot ayarları bölümünden sesini açın',
  'The mapping waits. Put right what is wrong, then press “Go on”.': 'Harita çıkarma bekliyor. Sorunu giderin, sonra “Devam et”e basın.',
  'The robot does not get on, or has lost its place. Turn the light on where it is and look whether something holds it, then press “Go on”.': 'Robot ilerleyemiyor ya da yerini şaşırdı. Bulunduğu yerde ışığı açın, bir şeye takılıp takılmadığına bakın, sonra “Devam et”e basın.',
  'It gave up looking for its dock. Steer it to half a metre in front of the dock, or set it there by hand. It needs light to find it.': 'İstasyonunu aramaktan vazgeçti. Robotu istasyonun yarım metre önüne kadar sürün ya da elle oraya koyun. Bulmak için ışığa ihtiyacı var.',
  '"{map}" stays the map in use.': 'Kullanılan harita “{map}” olarak kalıyor.', 'Before single rooms, let it clean everything once.': 'Tek tek odalardan önce bir kez tüm evi temizletin.',
  'This robot would not map without cleaning, so it is doing a quiet clean instead.': 'Robot temizlik yapmadan harita çıkarmadı; bunun yerine sessizce temizleyerek çıkarıyor.',
  'The quiet hours were in China time. They are now 22:00 to 08:00 here.': 'Sessiz saatler Çin saatine göreydi. Artık buranın saatiyle 22:00–08:00.',
  'The clean planned for {time} was missed: the computer was asleep.': '{time} temizliği kaçırıldı: bilgisayar uykudaydı.', 'A scheduled clean was skipped: the robot was busy.': 'Zamanı gelen temizlik atlandı: robot meşguldü.',
  'Scheduled clean started.': 'Zamanı gelen temizlik başladı.', 'Scheduled clean did not start: {why}': 'Zamanı gelen temizlik başlamadı: {why}',
  'that run has no map': 'o turun haritası yok', 'that run has no map that can be read': 'o turun okunabilir bir haritası yok', 'there is no map from the robot yet': 'robottan henüz harita gelmedi', 'no account connected': 'bağlı hesap yok',
  'the account has no such file': 'hesapta böyle bir dosya yok', 'fetching a map failed: HTTP {code}': 'harita getirilemedi: HTTP {code}', 'this computer has no address on the home network now': 'bu bilgisayarın şu an ev ağında bir adresi yok',
  'unknown task': 'bilinmeyen görev', 'unknown setting': 'bilinmeyen ayar', 'that is not a time': 'bu geçerli bir saat değil', 'unknown part': 'bilinmeyen parça',
  'no such map': 'böyle bir harita yok', 'no such room': 'böyle bir oda yok', 'no such door': 'böyle bir kapı yok', 'no such furniture': 'böyle bir eşya yok', 'no such version': 'böyle bir sürüm yok', 'unknown furniture': 'bilinmeyen eşya', 'unknown edit': 'bilinmeyen değişiklik',
  'that line is too short': 'bu çizgi çok kısa', 'that line does not cut a room in two': 'bu çizgi bir odayı ikiye bölmüyor', 'choose two rooms to merge': 'birleştirmek için iki oda seçin',
  'more rooms cannot be found by itself: use Cut': 'kendiliğinden daha çok oda bulunamadı: “Böl”ü kullanın', 'fewer rooms cannot be found by itself: use Join': 'kendiliğinden daha az oda bulunamadı: “Birleştir”i kullanın',
  'nothing to undo': 'geri alınacak bir şey yok', 'that file is not a map': 'bu dosya bir harita değil',

  // In the words of what it is built on
  'vacuum offline': 'robot çevrimdışı', 'fetch failed': 'internete ulaşılamadı', 'The operation was aborted due to timeout': 'cevap zamanında gelmedi',

  // Logging in to Xiaomi (vacuum-setup.mjs)
  'Log in to Xiaomi': 'Xiaomi hesabınızla giriş yapın', 'The robot has to be in the Xiaomi Home app, and switched on.': 'Robot, Xiaomi Home uygulamasına ekli ve açık olmalı.',
  'Scan the code with the Xiaomi Home app, and confirm on the phone.': 'Kodu Xiaomi Home uygulamasıyla okutun ve telefonda onaylayın.', 'The login is kept on this computer only, and your password is never seen.': 'Giriş bilgisi yalnızca bu bilgisayarda saklanır, parolanız hiç görülmez.',
  "Or log in on Xiaomi's own page": 'Ya da Xiaomi’nin kendi sayfasında giriş yapın', 'Getting a code…': 'Kod alınıyor…', 'Waiting for you.': 'Sizi bekliyor.', 'This code works for {n} more seconds.': 'Bu kod {n} saniye daha geçerli.',
  'Logged in. Looking for the robot…': 'Giriş yapıldı. Robot aranıyor…', 'Done. You can close this page.': 'Tamam. Bu sayfayı kapatabilirsiniz.', 'This has stopped. Open the app again.': 'Program durdu. Uygulamayı yeniden açın.',
  'Sign in on this phone': 'Bu telefonda giriş yap', "It is Xiaomi's own page: the password stays there. Come back here afterwards.": 'Açılan sayfa Xiaomi’nin kendi sayfasıdır: parolanız orada kalır. Sonra buraya dönün.',
  'Connect another way': 'Başka yolla bağlan',
  'The login is kept on this phone only.': 'Giriş bilgisi yalnızca bu telefonda saklanır.', 'Or scan this code with the Xiaomi Home app on another phone.': 'Ya da bu kodu başka bir telefondaki Xiaomi Home uygulamasıyla okutun.', 'Done.': 'Tamam.',
  'Xiaomi did not complete the login': 'Xiaomi girişi tamamlamadı', 'nobody logged in within 20 minutes': '20 dakika içinde giriş yapılmadı', 'this account has no robot vacuum that is switched on: is it in the Xiaomi Home app?': 'bu hesapta açık bir robot süpürge yok: Xiaomi Home uygulamasına ekli mi?',

  // Starting the program
  'the login to Xiaomi did not work. Open the app to try again': 'Xiaomi girişi olmadı. Yeniden denemek için uygulamayı açın', 'the Xiaomi login has run out: close the app and open it again': 'Xiaomi oturumunun süresi doldu: uygulamayı kapatıp yeniden açın',
  'Quarc Rover is ready: {address}': 'Quarc Rover hazır: {address}', 'Quarc Rover is already running: {address}': 'Quarc Rover zaten çalışıyor: {address}',
  'On a phone on the same Wi-Fi, scan the code in the app (More, Open on a phone) or open {address}': 'Aynı Wi-Fi ağındaki telefonda uygulamadaki kodu okutun (Diğer, Telefonda aç) ya da şu adresi açın: {address}',
  'This computer has no address on the home network that a phone could reach.': 'Bu bilgisayarın ev ağında telefondan ulaşılabilecek bir adresi yok.',
  'The robot does not answer yet: the app starts all the same.': 'Robot henüz cevap vermiyor: uygulama yine de açılıyor.',
  'Cannot start: {why}': 'Başlatılamıyor: {why}', 'Something else is using port {port}.': '{port} numaralı bağlantı noktasını başka bir program kullanıyor.',
  'the account does not know where the robot is: is it on?': 'hesap robotun nerede olduğunu bilmiyor: robot açık mı?',
  'there is no connection to the internet': 'internet bağlantısı yok',
};

let now = 'tr';
export const missing = new Set();  // asked for in Turkish, but not there
export function speak(language) { now = Object.hasOwn(LANGUAGES, language ?? '') ? language : 'tr'; }
export const language = () => now;
export const locale = () => (now === 'tr' ? 'tr-TR' : 'en-GB');

// A text marked for translating later, alone or with its values.
export const w = (text) => text;
export const said = (text, values) => [text, values];

// On the phone that runs the app by itself there is no computer to speak of.
const PHONE = {
  'Is the computer awake, and the app running on it?': w('Close the app and open it again.'),
  'Scan the code on the computer again: More, Open on a phone.': w('Close the app and open it again.'),
  'the computer does not answer': w('the app on this phone does not answer'),
  '“{map}” moves to the bin folder on the computer.': w('“{map}” moves to the bin folder on this phone.'),
  'Stops the program on the computer': w('Stops it on this phone'),
  'Works only while the app is open on the computer, and the computer is awake.': w('Works only while the phone is switched on and on the Wi-Fi at home.'),
  'The maps in this app are separate and stay on this computer.': w('The maps in this app are separate and stay on this phone.'),
  'The clean planned for {time} was missed: the computer was asleep.': w('The clean planned for {time} was missed: the phone was not ready.'),
  'the robot does not answer': w('the robot does not answer: is this phone on the Wi-Fi at home?'),
  'Done. You can close this page.': w('Done.'),
};
let phone = false;
export function onThisPhone(yes = true) { phone = yes; }

export const num = (n, digits) => Number(n).toLocaleString(locale(), { maximumFractionDigits: digits ?? 1, minimumFractionDigits: digits ?? 0, useGrouping: false });
export const pct = (n) => (now === 'tr' ? `%${n ?? '?'}` : `${n ?? '?'} %`);
// Turkish has two i's. Said by hand too: the Node inside the Android app does not know.
export const cap = (s) => (s ? (now === 'tr' && s[0] === 'i' ? 'İ' : s[0].toLocaleUpperCase(locale())) + s.slice(1) : '');
export const lower = (s) => (now === 'tr' ? s.replace(/I/g, 'ı').replace(/İ/g, 'i') : s).toLocaleLowerCase(locale());

const fill = (text, values, show) => text.replace(/\|\w+$/, '').replace(/\{(\w+)\}/g, (_, key) => show(values?.[key]));

// A text in the language of the moment. A value can be a text itself (a list: the
// text, then its values) or names of rooms and maps ({ names }).
export function t(text, values) {
  if (phone && Object.hasOwn(PHONE, text)) text = PHONE[text];
  if (now === 'tr' && !Object.hasOwn(TR, text)) missing.add(text);
  return fill(now === 'tr' ? TR[text] ?? text : text, values, (v) => (v == null ? '?' : Array.isArray(v) ? t(...v) : v.names ? v.names.map(named).join(', ') : typeof v === 'number' ? num(v) : String(v)));
}

// The same always in English: for the log, and for what reads the answers.
export function english(text, values) {
  return fill(text, values, (v) => (v == null ? '?' : Array.isArray(v) ? english(...v) : v.names ? v.names.join(', ') : String(v)));
}

// "3 rooms": Turkish leaves the word as it is after a number.
const ONES = { room: 'oda', area: 'alan', minute: 'dakika' };
export const plural = (n, one) => (now === 'tr' ? `${num(n)} ${ONES[one]}` : `${n} ${one}${n === 1 ? '' : 's'}`);

// An error that can be told in both languages.
export class Told extends Error {
  constructor(text, values) { super(english(text, values)); this.said = said(text, values); }
}
export const saidBy = (err) => err.said ?? (err.constructor.name === 'LoginExpired' ? said('the Xiaomi login has run out: close the app and open it again') : [err.message]);

// Names the app gave by itself are kept in English and shown in the language of
// the moment; names given by people stay as they are.
export const ROOM_NAMES = {
  living: w('Living room'), bedroom: w('Bedroom'), kitchen: w('Kitchen'), bathroom: w('Bathroom'), hall: w('Hall'), office: w('Office'),
  dining: w('Dining room'), storage: w('Storage'), balcony: w('Balcony'),
};
const GIVEN = new Set(Object.values(ROOM_NAMES));
export function named(name) {
  const s = String(name ?? '');
  if (now !== 'tr') return s;
  if (GIVEN.has(s)) return TR[s];
  return s.replace(/^Room (\d+)$/, 'Oda $1').replace(/^Home (\d{4})-(\d\d)-(\d\d)/, 'Ev $3.$2.$1').replace(/^Run of (\d{4})-(\d\d)-(\d\d)/, 'Tur $3.$2.$1')
    .replace(/^Imported map$/, 'Açılan harita').replace(/ \(copy\)/g, ' (kopya)');
}
