export function isGeneratedDatabaseName(name) {
  return /^gamejam_teacher_(?:stage|old|rollback)_[a-f0-9]{20}$/.test(name);
}

export function assertGeneratedDatabaseName(name) {
  if (!isGeneratedDatabaseName(name)) throw new Error('Sıfırlama dışı bir veritabanı silinemez.');
  return name;
}
