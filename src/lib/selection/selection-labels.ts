const labels: Record<string, string> = {
  submitted:'Gönderildi', under_review:'İncelemede', accepted:'Kabul edildi',
  waitlisted:'Yedek', rejected:'Reddedildi', withdrawn:'Geri çekildi', draft:'Taslak',
  unverified:'Doğrulanmadı', pending_review:'İnceleme bekliyor', verified:'Doğrulandı',
  pending:'Bekliyor', sent:'Gönderildi', retry_scheduled:'Yeniden denenecek', failed:'Başarısız',
  selection_accepted:'Kabul bildirimi', selection_rejected:'Ret bildirimi',
  selection_waitlisted:'Yedek bildirimi', waitlist_invited:'Yedek daveti',
  ok:'Başarılı', timeout:'Zaman aşımı', error:'Hata', disabled:'Kapalı',
  student_certificate:'Öğrenci belgesi', transcript:'Transkript', clean:'Temiz',
  quarantine:'Karantina', general:'Genel',
};
export function selectionLabel(value: string) { return labels[value] ?? value; }
