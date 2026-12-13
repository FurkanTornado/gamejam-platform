UPDATE roles
SET display_name = CASE code
      WHEN 'assistant' THEN 'Yardımcı Eğitmen'
      WHEN 'applicant' THEN 'Başvuru Sahibi'
      ELSE display_name
    END,
    pdf_name_verified = true
WHERE code IN (
  'system_admin',
  'organizer',
  'instructor',
  'assistant',
  'jury',
  'participant',
  'applicant',
  'visitor'
);
