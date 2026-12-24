-- Test-only repair: restore the original Manager invoice description (البيان)
-- as the document note for imported invoices, and record the item stock in the
-- warehouse where the item is actually sold (purchase invoices were posted to
-- the purchased-goods warehouse while sales left the finished-goods warehouse,
-- so items sold as finished goods showed negative balances).
begin;

create temporary table _mgr_invoice_notes(
  kind text not null, ref text not null, doc_number text not null, note text not null
) on commit drop;
insert into _mgr_invoice_notes(kind,ref,doc_number,note) values
  ('P','2','MGR-PI-2','قميص اكسفورد مستورد'),
  ('P','8','MGR-PI-8','قماش بوبلين ليكرا وكتان اسباني وبسكوتة مخلوط'),
  ('P','9','MGR-PI-9','كارت وتكت صيني'),
  ('P','10','MGR-PI-10','سوستة 15سم'),
  ('P','11','MGR-PI-11','ياقات تريكو'),
  ('P','12','MGR-PI-12','نسيج جنب'),
  ('P','13','MGR-PI-13','تصنيع تيشيرت بسكوتة نص سوستة'),
  ('P','14','MGR-PI-14','شراء نسيج جنب وتكت صيني'),
  ('P','15','MGR-PI-15','شراء توبين زيتي وسكري بسكوتة مخلوط'),
  ('P','16','MGR-PI-16','بسكوتة قطن'),
  ('P','17','MGR-PI-17','تصنيع قميص كتان اسباني'),
  ('P','18','MGR-PI-18','الشحن الخاص بالتكت العريض بدون مقاس'),
  ('P','19','MGR-PI-19','تصنيع تيشيرت بسكوته V'),
  ('P','20','MGR-PI-20','قماش تطيعم احمر'),
  ('P','21','MGR-PI-21','سوست مصبغة للتيشيرت البسكوتة القطن'),
  ('P','22','MGR-PI-22','ياقات تريكو للبسكوتة القطن'),
  ('P','23','MGR-PI-23','ياقات ومنشتات تريكو للبسكوتةV'),
  ('P','24','MGR-PI-24','نسيج جنب للبسكوتة القطن'),
  ('P','25','MGR-PI-25','شراء تكت وكارت وتعليمات غسيل Paul & Shark'),
  ('P','26','MGR-PI-26','تطريز قميص قصات'),
  ('P','27','MGR-PI-27','تصنيع قميص Paul & shark'),
  ('P','28','MGR-PI-28','تصنيع تيشيرت بسكوتة قطن نص سوستة'),
  ('P','29','MGR-PI-29','تصنيع قميص اكسفورد مطرز خاص'),
  ('P','30','MGR-PI-30','نسيج جنب رفيع للتيشيرتات'),
  ('P','31','MGR-PI-31','بسكوتة قطن 5 الوان'),
  ('P','32','MGR-PI-32','قماش ماجيك مخلوط'),
  ('P','33','MGR-PI-33','ياقات ومنشتات تريكو'),
  ('P','34','MGR-PI-34','سوستة 15 سم'),
  ('P','35','MGR-PI-35','تصنيع تيشيرت بسكوتة قطن نص سوستة'),
  ('P','36','MGR-PI-36','تصنيع تيشيرت ماجيك نص سوستة'),
  ('P','37','MGR-PI-37','توب ماجيك اسود'),
  ('P','38','MGR-PI-38','تصنيع تيشيرت رجلام'),
  ('P','39','MGR-PI-39','تصنيع بواقي البسكوتة القطن والماجيك تكلفة التصنيع 30 ج وفيه 600ج بتوع 4 قطع ملك لسامح'),
  ('P','40','MGR-PI-40','تطريز قميص اكسفورد خاص'),
  ('P','41','MGR-PI-41','قميص قصات Parada'),
  ('P','42','MGR-PI-42','جاكت بيسبول وتر بروف'),
  ('P','43','MGR-PI-43','قميص جبردين مبطن'),
  ('P','44','MGR-PI-44','قميص جوخ سادة'),
  ('P','45','MGR-PI-45','جاكت وتربروف لياقة'),
  ('P','46','MGR-PI-46','جاكت وتر بروف Prada'),
  ('P','47','MGR-PI-47','جاكت بامب وتربروف'),
  ('P','48','MGR-PI-48','قميص جوخ سادة'),
  ('P','49','MGR-PI-49','سويت شيرت قطيفة'),
  ('P','50','MGR-PI-50','جاكت قطيفة سادة'),
  ('P','51','MGR-PI-51','جاكت جبردين سادة'),
  ('P','52','MGR-PI-52','جاكت وتربروف بيسبول'),
  ('P','53','MGR-PI-53','جاكت برادا'),
  ('P','54','MGR-PI-54','جاكت Tommy - جاكت Gucci'),
  ('P','55','MGR-PI-55','جاكت وتر بروف تومي- تم رد ثريه زيتي 5 قطع بتاريخ 05/02/2026'),
  ('P','56','MGR-PI-56','جاكت بيسبول وتر بروف'),
  ('P','57','MGR-PI-57','جاكت Lacost - جاكت Boss'),
  ('P','58','MGR-PI-58','جاكت تومي قصات - ديربي Tommy'),
  ('P','59','MGR-PI-59','جاكت بامب 5 طقم'),
  ('P','60','MGR-PI-60','جاكت بيسبول 10 اسود - 5 كحلي - 5 زيتي'),
  ('P','61','MGR-PI-61','جاكت Gucci ابيض واسود'),
  ('P','62','MGR-PI-62','جاكت Prada 4 الوان'),
  ('P','63','MGR-PI-63','جاكت بيسبول 3 كحلي - 3 زيتي - 6 اسود'),
  ('P','64','MGR-PI-64','جاكت Tommy - ديربي ملون'),
  ('P','65','MGR-PI-65','جاكت Boss بييهات تم خصم 10 ج في اخير 5 طقم'),
  ('P','66','MGR-PI-66','جاكت Tommy ديربي مطبوع'),
  ('P','67','MGR-PI-67','جاكت وتربروف PRADA'),
  ('P','68','MGR-PI-68','جاكت Gant وتر بروف'),
  ('P','69','MGR-PI-69','جاكت وتر بروف متنوع'),
  ('P','70','MGR-PI-70','قميص جبردين محجر ومطبوع'),
  ('P','71','MGR-PI-71','قميص جبردين محجر ومطبوع'),
  ('P','72','MGR-PI-72','توب اسود'),
  ('P','73','MGR-PI-73','تيشيرت راوند مقلم (الجهيني)'),
  ('P','74','MGR-PI-74','تيشيرت بولو لياقة جينز'),
  ('P','75','MGR-PI-75','تشيرت صيفي مخطط انترلوك'),
  ('P','76','MGR-PI-76','فاتورة تصنيع قميص قصات Gucci'),
  ('P','77','MGR-PI-77','فاتورة تظريز قميص Gucci قصات'),
  ('P','78','MGR-PI-78','قماش جبردين'),
  ('P','79','MGR-PI-79','قماش تطعيم زيتي 9 م اكسفورد - 4.5 م بوبلين احمر'),
  ('P','80','MGR-PI-80','شغل تم استلامه من عبد الرحمن للزمراني'),
  ('P','82','MGR-PI-82','تيشيرت كاردونيه نص سوستة'),
  ('P','83','MGR-PI-83','تيشيرت صيفي 11 طقم'),
  ('P','84','MGR-PI-84','نثريات + جيرسيه +شريط+ جلده'),
  ('P','85','MGR-PI-85','تطريز 500 قطعة لشغل خوليو'),
  ('P','86','MGR-PI-86','جاكت وتربروف Moncler'),
  ('P','87','MGR-PI-87','جاكت وتربروف بيسبول (اسود 20 - كحلي 5 - زيتي 10 - رصاصي فاتح 5 - رصاصي غامق 5)'),
  ('P','88','MGR-PI-88','قماش وتربروف'),
  ('P','89','MGR-PI-89','تكلفة تصنيع 360 قطعة Tommy'),
  ('P','90','MGR-PI-90','جاكت وتر بروف قصات Lacoste'),
  ('P','91','MGR-PI-91','جاكت جوخ + جاكت قصات lacoste'),
  ('P','92','MGR-PI-92','جاكت جوخ'),
  ('P','93','MGR-PI-93','جاكت urban'),
  ('P','94','MGR-PI-94','ديربي Tommy'),
  ('P','95','MGR-PI-95','تطريز Tommy Hilfiger'),
  ('P','96','MGR-PI-96','شريط تومي'),
  ('P','97','MGR-PI-97','جاكت وتر بروف Tommy شرائط'),
  ('P','98','MGR-PI-98','جاكت وتربروف Lacoste'),
  ('P','99','MGR-PI-99','3توب كابوتنيه 4 توب وتربروف ابيض واسود+4 توب بطانة سادة'),
  ('P','100','MGR-PI-100','قماش وتربروف زيتي عمليات - للاكوست القصات'),
  ('P','101','MGR-PI-101','2.63 ك ديربي جاكت + 15 ك اكياس'),
  ('P','102','MGR-PI-102','3 طقم بولو - 3 طقم Hugo'),
  ('P','103','MGR-PI-103','جاكت تومي بييهات'),
  ('P','104','MGR-PI-104','4 طقم جاكت Tommy بييهات'),
  ('P','105','MGR-PI-105','2 توب وتربروف ابيض واسود +200 سوستة زيتي عمليات 8م'),
  ('P','106','MGR-PI-106','2طقم Lacoste - طقمين ميلتون Tommy'),
  ('P','107','MGR-PI-107','10 طقم وتربروف Tommy شرائط'),
  ('P','108','MGR-PI-108','5 توب بطانة سادة'),
  ('P','109','MGR-PI-109','4 توب كابوتيه'),
  ('P','111','MGR-PI-111','28 طقم Lacoste قصات'),
  ('P','112','MGR-PI-112','41.45 ك ديربي مكتوب'),
  ('P','113','MGR-PI-113','ديربي جاكت مقلم 93ك ومكتوب26.8 ك'),
  ('P','114','MGR-PI-114','ديربي جاكت مقلم 60.5ك + 5 سوستة زيتي عمليات 5م'),
  ('P','115','MGR-PI-115','200 سوستة ابيض _ 200 سوستة اسود'),
  ('P','116','MGR-PI-116','35 رول سلامينا'),
  ('P','117','MGR-PI-117','تصنيع Armani ديربي مكتوب'),
  ('P','118','MGR-PI-118','تكلفة تطريز Armani'),
  ('P','119','MGR-PI-119','بطانة سادة - قماش وتربروف - سوستة'),
  ('P','120','MGR-PI-120','جاكت وتر بروف BALMAIN'),
  ('P','121','MGR-PI-121','سوستة كحلي - اكياس - توب وتربروف زيتي'),
  ('P','122','MGR-PI-122','سوستة كحلي - اكياس - توب وتربروف زيتي'),
  ('P','123','MGR-PI-123','تطريز Tommy'),
  ('P','124','MGR-PI-124','تطريز Lacoste'),
  ('P','125','MGR-PI-125','تطريز Tommy'),
  ('P','126','MGR-PI-126','حساب جاكت وتربروف Armani'),
  ('S','11','MGR-SI-11','قميص بابل سادة'),
  ('S','12','MGR-SI-12','قميص جبردين محجر'),
  ('S','13','MGR-SI-13','قميص جبردين محجر'),
  ('S','14','MGR-SI-14','قميص بابل سادة'),
  ('S','15','MGR-SI-15','قميص بابل سادة'),
  ('S','16','MGR-SI-16','قميص اكسفورد - بنجالين - بابل سادة'),
  ('S','17','MGR-SI-17','تيشيرت بسكوتة نص سوستة'),
  ('S','18','MGR-SI-18','تيشيرت بسكوتة نص سوستة'),
  ('S','19','MGR-SI-19','تيشيرت بسكوتة نص سوستة'),
  ('S','20','MGR-SI-20','تيشيرت بسكوتة نص سوستة'),
  ('S','21','MGR-SI-21','تيشيرت بسكوتة نص سوستة'),
  ('S','22','MGR-SI-22','تيشيرت بسكوتة نص سوستة'),
  ('S','23','MGR-SI-23','قميص كتان اسباني'),
  ('S','24','MGR-SI-24','قميص كتان اسباني'),
  ('S','25','MGR-SI-25','قميص كتان اسباني'),
  ('S','26','MGR-SI-26','قميص كتان اسباني - جبردين مطبوع'),
  ('S','27','MGR-SI-27','قميص بوبلين Pual & Shark'),
  ('S','28','MGR-SI-28','قميص بوبلين Pual & Shark'),
  ('S','29','MGR-SI-29','قميص بوبلين Pual & Shark'),
  ('S','30','MGR-SI-30','قميص كتان نص لياقة'),
  ('S','31','MGR-SI-31','تيشيرت بسكوتة V'),
  ('S','32','MGR-SI-32','تيشيرت بسكوتة V'),
  ('S','33','MGR-SI-33','تيشيرت بسكوتة V'),
  ('S','34','MGR-SI-34','تيشيرت بسكوتة V'),
  ('S','35','MGR-SI-35','تيشيرت بسكوتة V'),
  ('S','36','MGR-SI-36','تسليم تيشيرت بسكوتة قطن'),
  ('S','37','MGR-SI-37','تسليم تيشيرت بسكوتة قطن'),
  ('S','38','MGR-SI-38','تيشيرت بسكوتة قطن نص سوستة'),
  ('S','39','MGR-SI-39','قميص بوبلين us polo عادي وخاص - قميص بوبلين Tommy'),
  ('S','40','MGR-SI-40','قميص pual& shark - قميص بوبلين us polo عادي - قميص بوبلين Tommy'),
  ('S','41','MGR-SI-41','قميص pual& shark - قميص بوبلين us polo عادي وخاص - قميص بوبلين Tommy'),
  ('S','42','MGR-SI-42','قميص بوبلين us polo عادي وخاص'),
  ('S','43','MGR-SI-43','قميص بوبلين Tommy'),
  ('S','44','MGR-SI-44','قميص بوبلين us polo خاص'),
  ('S','45','MGR-SI-45','قميص بوبلين us polo عادي - قميص بوبلين Tommy'),
  ('S','46','MGR-SI-46','تيشيرت بسكوتة قطن نص سوستة'),
  ('S','48','MGR-SI-48','قميص بوبلين us polo عادي - قميص بوبلين Tommy - تيشيرت ماجيك'),
  ('S','51','MGR-SI-51','تيشيرت ماجيك'),
  ('S','52','MGR-SI-52','تسليم تيشرت ماجيك نص سوستة - 156 قطعة +16قطعة'),
  ('S','53','MGR-SI-53','تيشيرت ماجيك رجلام'),
  ('S','54','MGR-SI-54','تيشيرت ماجيك رجلام'),
  ('S','55','MGR-SI-55','تيشيرت ماجيك رجلام 6 الوان'),
  ('S','56','MGR-SI-56','طقم ماجيك رجلام'),
  ('S','57','MGR-SI-57','بواقي بسكوتة قطن وماجيك'),
  ('S','58','MGR-SI-58','قطعتين تم حسابهم بدل القميص الكتان وواحده اتحاسب عليها كاش'),
  ('S','60','MGR-SI-60','طقمين قميص Polo - Tommy'),
  ('S','64','MGR-SI-64','قطعة تيشيرت ماجيك رجلام بدل القميص الكتان'),
  ('S','65','MGR-SI-65','جاكت بيسبول وتر بروف'),
  ('S','67','MGR-SI-67','جاكت بيسبول وتر بروف - قميص جبردين مبطن'),
  ('S','68','MGR-SI-68','جاكت ووتر بروف - قميص جوخ سادة'),
  ('S','69','MGR-SI-69','جاكت وتر بروف PARDA'),
  ('S','72','MGR-SI-72','جاكت وتر بروف - قميص جوح'),
  ('S','73','MGR-SI-73','جاكت قطيفة'),
  ('S','74','MGR-SI-74','جاكت قطيفة + سويت شيرت قطيفة'),
  ('S','75','MGR-SI-75','جاكت قطيفة'),
  ('S','76','MGR-SI-76','جاكت جبردين'),
  ('S','77','MGR-SI-77','جاكت جبردين Prada - تم تسلميه 15 قطعة يوم 03/01/2025 - تم ارجاعهم يوم 12/01/2026'),
  ('S','78','MGR-SI-78','جاكت جبردين سادة'),
  ('S','79','MGR-SI-79','جاكت وتربروف بيسبول Xl : 5Xl'),
  ('S','80','MGR-SI-80','جاكت وتر بروف PARDA'),
  ('S','81','MGR-SI-81','جاكت Tommy - جاكت Gucci'),
  ('S','82','MGR-SI-82','جاكت وتر بروف تومي'),
  ('S','83','MGR-SI-83','جاكت وتر بروف تومي'),
  ('S','84','MGR-SI-84','جاكت بيسبول وتر بروف'),
  ('S','85','MGR-SI-85','جاكت وتر بروف تومي'),
  ('S','86','MGR-SI-86','جاكت Lacoste - جاكت Boss'),
  ('S','87','MGR-SI-87','جاكت تومي قصات - ديربي Tommy'),
  ('S','88','MGR-SI-88','جاكت بامب 60 قطعة - جاكت بيسبول 80'),
  ('S','89','MGR-SI-89','جاكت Gucci ابيض واسود'),
  ('S','90','MGR-SI-90','جاكت Prada 4 الوان - جاكت بيسبول 3 الوان'),
  ('S','91','MGR-SI-91','جاكت Tommy - ديربي ملون - تم خصم 15ج على اخر 5 طقم'),
  ('S','92','MGR-SI-92','جاكت Boss بييهات'),
  ('S','93','MGR-SI-93','جاكت تومي قصات - ديربي Tommy'),
  ('S','94','MGR-SI-94','جاكت وتر بروف PARDA- تم تبديله مع التومي'),
  ('S','95','MGR-SI-95','6 طقم Prada + طقم تومي ديربي Tommy'),
  ('S','96','MGR-SI-96','جاكت وتر بروف Gant'),
  ('S','97','MGR-SI-97','جاكت وتر بروف متنوع'),
  ('S','98','MGR-SI-98','قميص جبردين محجز + قميص جاكار'),
  ('S','99','MGR-SI-99','قميص اكسفورد'),
  ('S','100','MGR-SI-100','قميص جبردين Alo + تيشيرت صيفي'),
  ('S','101','MGR-SI-101','تيشيرت بولو لياقة جينز'),
  ('S','102','MGR-SI-102','قميص اكسفورد مستورد+ 12 قطعة بنجالين تم الحساب عليهم مع تصفية الحساب يوم 24/08/2026'),
  ('S','103','MGR-SI-103','قميص اكسفورد سادة + قميص اكسفورد تطريز'),
  ('S','104','MGR-SI-104','تيشيرت صيفي انترلوك مخطط'),
  ('S','105','MGR-SI-105','قميص بوبلين Gucci'),
  ('S','106','MGR-SI-106','قميص بوبلين Gucci'),
  ('S','107','MGR-SI-107','شغل من عبد الرحمن + Gucci'),
  ('S','108','MGR-SI-108','تيشيرت كاردونيه نص سوستة'),
  ('S','109','MGR-SI-109','تيشيرت صيفي 11 طقم'),
  ('S','110','MGR-SI-110','تيشيرت كاردونية نص سوستة'),
  ('S','111','MGR-SI-111','10 طقم جوتشي + 10 طقم ارماني'),
  ('S','112','MGR-SI-112','قميص جبردين قصات لامارتينا'),
  ('S','113','MGR-SI-113','قميص جبردين قصات - Tommy'),
  ('S','114','MGR-SI-114','قميص جبردين قصات - Hermes'),
  ('S','115','MGR-SI-115','جاكت وتربروف Moncler 24 قطعة - جاكت بيسبول وتر بروف 180 قطعة'),
  ('S','116','MGR-SI-116','جاكت وتربروف قصات Lacoste'),
  ('S','117','MGR-SI-117','جاكت وتربروف قصات Lacoste - جاكت جوخ'),
  ('S','118','MGR-SI-118','جاكت جوخ'),
  ('S','119','MGR-SI-119','جاكت وتربروف Urban'),
  ('S','120','MGR-SI-120','جاكت وتبر بروف Tommy'),
  ('S','121','MGR-SI-121','جاكت وتر بروف تومي'),
  ('S','122','MGR-SI-122','جاكت وتربروف Tommy بشرائط'),
  ('S','123','MGR-SI-123','جاكت وتربروف Lacoste'),
  ('S','124','MGR-SI-124','جاكت وتربروف Lacoste'),
  ('S','125','MGR-SI-125','18 طقم Tommy قصات'),
  ('S','126','MGR-SI-126','جاكت وتر بروف Tommy - تم تسليم 2 طقم ثم طقم اضافي ناقص قطعة L كحلي'),
  ('S','127','MGR-SI-127','جاكت وتر بروف Tommy'),
  ('S','128','MGR-SI-128','جاكت وتر بروف Tommy'),
  ('S','129','MGR-SI-129','7 طقم جاكت وتربروف Tommy'),
  ('S','130','MGR-SI-130','3 طقم بولو - 3 طقم Hugo - 2 طقم Tommy بييهات'),
  ('S','131','MGR-SI-131','3 طقم بولو - 3 طقم Hugo - 2 طقم Tommy بييهات'),
  ('S','132','MGR-SI-132','2 طقم جاكت Tommy ببيهات'),
  ('S','133','MGR-SI-133','طقم وتربروف Lacoste - طقم ميلتون ابيض وكحلي'),
  ('S','134','MGR-SI-134','طقم ميلتون ابيض وكحلي'),
  ('S','135','MGR-SI-135','طقم وتربروف Lacoste'),
  ('S','136','MGR-SI-136','7 طقم Tommy شرائط'),
  ('S','137','MGR-SI-137','2 طقم Tommy شرائط'),
  ('S','138','MGR-SI-138','28 طقم Lacoste قصات'),
  ('S','139','MGR-SI-139','25 طقم Armani ديربي مكتوب'),
  ('S','140','MGR-SI-140','10 طقم Armani ديربي مكتوب + طقم Tommy شرائط'),
  ('S','141','MGR-SI-141','2 طقم Armani'),
  ('S','142','MGR-SI-142','جاكت BALMAIN'),
  ('S','143','MGR-SI-143','جاكت BALMAIN'),
  ('S','144','MGR-SI-144','2 طقم وتربروف Armani'),
  ('S','145','MGR-SI-145','جاكت وتربروف BALMAIN'),
  ('S','146','MGR-SI-146','طقم جاكت وتربروف Tommy'),
  ('S','147','MGR-SI-147','طقم جاكت وتربروف Tommy'),
  ('S','148','MGR-SI-148','3طقم جاكت وتربروف Tommy'),
  ('S','149','MGR-SI-149','3طقم جاكت وتربروف Tommy'),
  ('S','150','MGR-SI-150','2طقم جاكت وتربروف Tommy'),
  ('S','151','MGR-SI-151','2 طقم جاكت وتربروف Tommy'),
  ('S','152','MGR-SI-152','جاكت وتربروف BALMAIN'),
  ('S','153','MGR-SI-153','جاكت وتربروف BALMAIN'),
  ('S','154','MGR-SI-154','8 طقم جاكت وتربروف Tommy'),
  ('S','155','MGR-SI-155','2 طقم جاكت وتربروف Tommy');

\echo '=== notes to restore ==='
select kind, count(*) as invoices from _mgr_invoice_notes group by kind order by kind;

\echo '=== documents matched before update ==='
select d.document_type, count(*) as matched
from public.documents d
join _mgr_invoice_notes n
  on ((n.kind='S' and d.document_type='sales_invoice') or (n.kind='P' and d.document_type='purchase_invoice'))
 and (d.document_number = n.doc_number or d.document_number = n.ref)
where d.notes is null
   or d.notes in ('Direct sales invoice','Direct purchase invoice',
                  'Direct sales invoice (draft, no stock effect)',
                  'Direct purchase invoice (draft, no stock effect)')
group by d.document_type;

update public.documents d
set notes = n.note
from _mgr_invoice_notes n
where ((n.kind='S' and d.document_type='sales_invoice') or (n.kind='P' and d.document_type='purchase_invoice'))
  and (d.document_number = n.doc_number or d.document_number = n.ref)
  and (d.notes is null
       or d.notes in ('Direct sales invoice','Direct purchase invoice',
                      'Direct sales invoice (draft, no stock effect)',
                      'Direct purchase invoice (draft, no stock effect)'));

\echo '=== remaining placeholder notes ==='
select count(*) as placeholders_left from public.documents
where notes in ('Direct sales invoice','Direct purchase invoice',
                'Direct sales invoice (draft, no stock effect)',
                'Direct purchase invoice (draft, no stock effect)');

\echo '=== move purchase movements into the warehouse where the item is sold ==='
with sales_wh as (
  select distinct on (product_id) product_id, warehouse_id
  from public.stock_movements
  where movement_type = 'sales_invoice'
  group by product_id, warehouse_id
  order by product_id, sum(quantity_out) desc
)
update public.stock_movements sm
set warehouse_id = s.warehouse_id
from sales_wh s
where sm.product_id = s.product_id
  and sm.movement_type = 'purchase_invoice'
  and sm.warehouse_id <> s.warehouse_id;

\echo '=== rebuild cost layers for the moved items ==='
create temporary table _manager_item_value(sku text primary key, value numeric not null) on commit drop;
insert into _manager_item_value(sku,value) values
  ('MGR-0002',30851.33),('MGR-0051',102709.47),('MGR-0003',16720.00),
  ('MGR-0012',0),('MGR-0010',0);

do $fix$
declare v_org uuid; v_branch uuid; r record; w record;
begin
  select b.organization_id, b.id into v_org, v_branch from public.branches b order by b.created_at limit 1;
  for r in
    select p.id, mv.value,
           coalesce((select sum(x.qty) from (
             select sum(sm.quantity_in - sm.quantity_out) as qty
             from public.stock_movements sm where sm.product_id = p.id
             group by sm.warehouse_id) x where x.qty > 0), 0) as total_qty
    from public.products p join _manager_item_value mv on mv.sku = p.sku
  loop
    delete from public.stock_cost_layers where product_id = r.id;
    continue when r.total_qty <= 0 or r.value <= 0;
    for w in
      select sm.warehouse_id, sum(sm.quantity_in - sm.quantity_out) as qty
      from public.stock_movements sm where sm.product_id = r.id
      group by sm.warehouse_id having sum(sm.quantity_in - sm.quantity_out) > 0
    loop
      insert into public.stock_cost_layers(organization_id, branch_id, warehouse_id, product_id, quantity_remaining, unit_cost, layer_date)
      values (v_org, v_branch, w.warehouse_id, r.id, w.qty, r.value / r.total_qty, now());
    end loop;
  end loop;
end
$fix$;

\echo '=== negative warehouse balances left ==='
select p.sku, p.name_ar, w.code as warehouse, round(sum(sm.quantity_in - sm.quantity_out), 4) as balance
from public.stock_movements sm
join public.products p on p.id = sm.product_id
join public.warehouses w on w.id = sm.warehouse_id
group by p.sku, p.name_ar, w.code
having sum(sm.quantity_in - sm.quantity_out) < -0.0001
order by 4;

\echo '=== layer totals ==='
select round(sum(quantity_remaining), 4) as layer_qty, round(sum(quantity_remaining * unit_cost), 2) as layer_value
from public.stock_cost_layers;

commit;
