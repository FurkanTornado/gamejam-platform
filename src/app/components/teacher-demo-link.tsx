export function TeacherDemoLink() {
  const configured = process.env.DEMO_TEACHER_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    const validHttps = url.protocol === 'https:';
    const validLocal = url.protocol === 'http:' && url.hostname === 'localhost';
    if ((!validHttps && !validLocal) || url.username || url.password || url.hash) return null;
    return <p className="teacher-demo-entry"><a className="btn btn-primary" href={url.toString()}>Hoca girişi</a></p>;
  } catch { return null; }
}
