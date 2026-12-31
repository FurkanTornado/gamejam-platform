export function isDemoTeacherMode() {
  const teacherValue = typeof process.env.DEMO_TEACHER_MODE === 'string'
    ? process.env.DEMO_TEACHER_MODE.trim()
    : '';
  const readOnlyValue = typeof process.env.DEMO_READ_ONLY === 'string'
    ? process.env.DEMO_READ_ONLY.trim()
    : '';
  if (teacherValue && teacherValue !== 'true' && teacherValue !== 'false') {
    throw new Error('DEMO_TEACHER_MODE yalnız true veya false olabilir.');
  }
  if (readOnlyValue && readOnlyValue !== 'true' && readOnlyValue !== 'false') {
    throw new Error('DEMO_READ_ONLY yalnız true veya false olabilir.');
  }
  if (teacherValue === 'true' && readOnlyValue === 'true') {
    throw new Error('DEMO_TEACHER_MODE ve DEMO_READ_ONLY aynı anda açılamaz.');
  }
  return teacherValue === 'true';
}
