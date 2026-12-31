'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { SocialPostDto } from '@/lib/social/social-repository';
import styles from '@/app/components/community-budget.module.css';

type FeedData = {
  event: { slug: string; name: string };
  canPost: boolean;
  isOrganizer: boolean;
  posts: SocialPostDto[];
  total: number;
  page: number;
  pageSize: number;
  albums: string[];
  albumsTruncated?: boolean;
  taggableMembers: { ref: string; name: string }[];
  taggableTeams: { id: string; name: string }[];
  draftPhotos: UploadedPhoto[];
};

type UploadedPhoto = {
  id: string;
  url: string;
  originalName: string;
  width: number | null;
  height: number | null;
};

type Props = {
  slug: string;
  initial: FeedData;
};

const MAX_PHOTOS = 6;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_CLIENT_DIMENSION = 1600;
const REFRESH_INTERVAL_MS = 15000;

async function optimizeImageInBrowser(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_CLIENT_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const needsResize = scale < 1 || file.size > 1_500_000;
    if (!needsResize) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const targetType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetType, targetType === 'image/jpeg' ? 0.85 : undefined),
    );
    if (!blob || (blob.size >= file.size && scale === 1)) return file;
    return blob;
  } catch {
    return file;
  }
}

export function SocialWallPanel({ slug, initial }: Props) {
  const [feed, setFeed] = useState(initial);
  const [albumFilter, setAlbumFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(initial.page);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  // Composer state (preserved on failed upload or submit!)
  const [caption, setCaption] = useState('');
  const [album, setAlbum] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [visibility, setVisibility] = useState<'event_members' | 'public'>('event_members');
  const [taggedMemberRefs, setTaggedMemberRefs] = useState<string[]>([]);
  const [taggedTeamIds, setTaggedTeamIds] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [uploadedPhotos, setUploadedPhotos] = useState<UploadedPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [posting, setPosting] = useState(false);

  // Comment & report drafts
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [reportTarget, setReportTarget] = useState<{ type: 'post' | 'comment'; id: string } | null>(null);
  const [reportReason, setReportReason] = useState('');

  const [reducedMotion, setReducedMotion] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const filterRef = useRef({ albumFilter: '', dateFrom: '', dateTo: '', page: 1 });
  filterRef.current = { albumFilter, dateFrom, dateTo, page };

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const loadFeed = useCallback(
    async (opts?: { album?: string; from?: string; to?: string; targetPage?: number; silent?: boolean }) => {
      const a = opts?.album ?? filterRef.current.albumFilter;
      const f = opts?.from ?? filterRef.current.dateFrom;
      const t = opts?.to ?? filterRef.current.dateTo;
      const p = opts?.targetPage ?? filterRef.current.page;
      if (!opts?.silent) setLoading(true);
      try {
        const sp = new URLSearchParams({ page: String(p) });
        if (a) sp.set('album', a);
        if (f) sp.set('dateFrom', f);
        if (t) sp.set('dateTo', t);
        const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/posts?${sp.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          const json = await res.json().catch(() => null);
          if (!opts?.silent) setError(json?.error?.message || 'Paylaşımlar yüklenemedi.');
          return;
        }
        const data = (await res.json()) as FeedData;
        setFeed(data);
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [slug],
  );

  // Live refresh wall — pauses automatically when tab is hidden or reduced-motion is preferred.
  useEffect(() => {
    if (!autoRefresh || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadFeed({ silent: true });
    }, REFRESH_INTERVAL_MS);
    const onVisibility = () => {
      if (!document.hidden) void loadFeed({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autoRefresh, reducedMotion, loadFeed]);

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setError('');
    setSuccess('');

    if (uploadedPhotos.length + files.length > MAX_PHOTOS) {
      setError(`Bir paylaşımda en fazla ${MAX_PHOTOS} fotoğraf olabilir.`);
      return;
    }

    setUploading(true);
    try {
      for (const file of files) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
          throw new Error('Yalnız PNG, JPEG veya WebP görseli yükleyebilirsiniz.');
        }
        const optimized = await optimizeImageInBrowser(file);
        if (optimized.size > MAX_UPLOAD_BYTES) {
          throw new Error(`"${file.name}" dosyası 5 MB sınırını aşıyor.`);
        }
        const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/media?purpose=post_photo`, {
          method: 'POST',
          headers: {
            'content-type': optimized.type || file.type,
            'x-file-name': encodeURIComponent(file.name),
          },
          body: optimized,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(json?.error?.message || 'Fotoğraf yüklenemedi.');
        }
        setUploadedPhotos((prev) => [...prev, json as UploadedPhoto]);
        setFeed((prev) => ({ ...prev, draftPhotos: [...prev.draftPhotos, json as UploadedPhoto] }));
      }
      setSuccess('Fotoğraf eklendi. Yazdığınız metin korunuyor.');
    } catch (err) {
      // Never clear caption/album/videoUrl on upload error!
      setError(err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.');
    } finally {
      setUploading(false);
    }
  }

  async function removeDraftPhoto(fileId: string) {
    setError('');
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/media?fileId=${encodeURIComponent(fileId)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error?.message || 'Fotoğraf silinemedi.');
      return;
    }
    setUploadedPhotos((prev) => prev.filter((p) => p.id !== fileId));
    setFeed((prev) => ({ ...prev, draftPhotos: prev.draftPhotos.filter((p) => p.id !== fileId) }));
  }

  async function handleCreatePost(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setPosting(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          caption,
          album,
          videoUrl: videoUrl.trim() || null,
          visibility,
          photoFileIds: uploadedPhotos.map((p) => p.id),
          taggedMemberRefs,
          taggedTeamIds,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Paylaşım gönderilemedi.');
      setCaption('');
      setAlbum('');
      setVideoUrl('');
      setVisibility('event_members');
      setTaggedMemberRefs([]);
      setTaggedTeamIds([]);
      setMemberSearch('');
      setUploadedPhotos([]);
      setPage(1);
      await loadFeed({ targetPage: 1 });
      setSuccess('Paylaşımınız yayımlandı.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paylaşım gönderilemedi.');
    } finally {
      setPosting(false);
    }
  }

  async function toggleLike(post: SocialPostDto) {
    setError('');
    const method = post.isLikedByMe ? 'DELETE' : 'POST';
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/posts/${encodeURIComponent(post.id)}/like`,
      { method },
    );
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error?.message || 'Beğeni güncellenemedi.');
      return;
    }
    setFeed((prev) => ({
      ...prev,
      posts: prev.posts.map((p) =>
        p.id === post.id ? { ...p, isLikedByMe: json.liked, likeCount: json.likeCount } : p,
      ),
    }));
  }

  async function submitComment(postId: string) {
    const body = (commentDrafts[postId] ?? '').trim();
    if (!body) return;
    setError('');
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      },
    );
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error?.message || 'Yorum gönderilemedi.');
      return;
    }
    setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    await loadFeed({ silent: true });
  }

  async function deletePost(postId: string) {
    setError('');
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/posts/${encodeURIComponent(postId)}`,
      { method: 'DELETE' },
    );
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error?.message || 'Paylaşım silinemedi.');
      return;
    }
    await loadFeed();
    setSuccess('Paylaşım silindi.');
  }

  async function removeMyTag(postId: string) {
    setError('');
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/posts/${encodeURIComponent(postId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'remove_my_tag' }),
      },
    );
    if (res.ok) await loadFeed({ silent: true });
  }

  async function deleteComment(commentId: string) {
    setError('');
    const res = await fetch(
      `/api/events/${encodeURIComponent(slug)}/social/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' },
    );
    if (res.ok) await loadFeed({ silent: true });
  }

  async function submitReport(event: FormEvent) {
    event.preventDefault();
    if (!reportTarget) return;
    setError('');
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        targetType: reportTarget.type,
        targetId: reportTarget.id,
        reason: reportReason,
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      setError(json?.error?.message || 'Bildirim gönderilemedi.');
      return;
    }
    setReportTarget(null);
    setReportReason('');
    setSuccess('İçerik bildiriminiz organizatör incelemesine iletildi.');
  }

  const waitingPhotos = feed.draftPhotos.filter((d) => !uploadedPhotos.some((p) => p.id === d.id));
  const query = memberSearch.trim().toLocaleLowerCase('tr');
  const memberMatches = query
    ? feed.taggableMembers.filter(
        (m) => !taggedMemberRefs.includes(m.ref) && m.name.toLocaleLowerCase('tr').includes(query),
      )
    : [];

  const totalPages = Math.max(1, Math.ceil(feed.total / feed.pageSize));

  return (
    <div className={styles.pageWrap}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.pageTitle}>Sosyal alan</h1>
          <p className={styles.pageLead}>
            {feed.event.name} ·{' '}
            {feed.canPost
              ? 'Etkinlik anlarını fotoğraf veya https video bağlantısıyla paylaşın.'
              : 'Herkese açık etkinlik paylaşımları.'}
          </p>
        </div>
        <label className={styles.checkboxLabel}>
          <input
            type="checkbox"
            checked={autoRefresh && !reducedMotion}
            disabled={reducedMotion}
            onChange={(e) => setAutoRefresh(e.target.checked)}
          />
          {reducedMotion ? 'Otomatik yenileme kapalı (hareket azaltma)' : 'Canlı yenileme'}
        </label>
      </div>

      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.noticeSuccess} role="status">
          {success}
        </p>
      )}

      {feed.canPost && (
        <section className={styles.panel} aria-labelledby="social-compose-title">
          <h2 id="social-compose-title" className={styles.panelTitle}>Yeni paylaşım</h2>
          <form className={styles.formGrid} onSubmit={handleCreatePost}>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              Açıklama
              <textarea
                className={styles.textarea}
                maxLength={3000}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Neler yapıyorsunuz?"
              />
            </label>
            <label className={styles.field}>
              Albüm (isteğe bağlı)
              <input
                className={styles.input}
                type="text"
                maxLength={100}
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Örn. Açılış Günü"
              />
            </label>
            <label className={styles.field}>
              Video bağlantısı (yalnız https)
              <input
                className={styles.input}
                type="url"
                maxLength={500}
                value={videoUrl}
                onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://..."
              />
            </label>
            <label className={styles.field}>
              Görünürlük
              <select
                className={styles.select}
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as 'event_members' | 'public')}
              >
                <option value="event_members">Yalnız etkinlik üyeleri</option>
                <option value="public">Herkese açık</option>
              </select>
            </label>
            <label className={styles.field}>
              Fotoğraf ekle (PNG/JPEG/WebP, en çok {MAX_PHOTOS}, 5 MB)
              <input
                className={styles.input}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                disabled={uploading || uploadedPhotos.length >= MAX_PHOTOS}
                onChange={handleFileSelect}
              />
              <span className="teacher-only-hint">Gerçek virüs taraması yapılmaz.</span>
            </label>

            {uploadedPhotos.length > 0 && (
              <div className={`${styles.photoGrid} ${styles.fieldWide}`}>
                {uploadedPhotos.map((photo) => (
                  <div key={photo.id} className={styles.photoItem}>
                    <img
                      className={styles.photoImg}
                      src={photo.url}
                      alt={photo.originalName}
                      width={photo.width ?? 320}
                      height={photo.height ?? 200}
                      loading="lazy"
                    />
                    <div className={styles.photoCaption}>
                      <span>{photo.originalName}</span>
                      <button
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        onClick={() => removeDraftPhoto(photo.id)}
                      >
                        Kaldır
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {waitingPhotos.length > 0 && (
              <details className={`${styles.field} ${styles.fieldWide}`}>
                <summary>Yükleyip paylaşmadığınız {waitingPhotos.length} fotoğraf var</summary>
                <div className={styles.photoGrid}>
                  {waitingPhotos.map((photo) => (
                    <div key={photo.id} className={styles.photoItem}>
                      <img className={styles.photoImg} src={photo.url} alt={photo.originalName}
                        width={photo.width ?? 320} height={photo.height ?? 200} loading="lazy" />
                      <div className={styles.photoCaption}>
                        <span>{photo.originalName}</span>
                        <button type="button" className={`btn btn-ghost ${styles.btnSmall}`}
                          disabled={uploadedPhotos.length >= MAX_PHOTOS}
                          onClick={() => setUploadedPhotos((prev) => [...prev, photo])}>
                          Ekle
                        </button>
                        <button type="button" className={`btn btn-ghost ${styles.btnSmall}`}
                          onClick={() => removeDraftPhoto(photo.id)}>
                          Sil
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {feed.taggableMembers.length > 0 && (
              <div className={`${styles.field} ${styles.fieldWide}`}>
                <label className={styles.field}>
                  Kişi etiketle
                  <input
                    className={styles.input}
                    type="search"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter in the search box must not publish the post.
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Ad yazarak arayın"
                  />
                </label>
                {query && (
                  <div className={styles.pickList} role="group" aria-label="Arama sonuçları">
                    {memberMatches.slice(0, 6).map((member) => (
                      <button
                        key={member.ref}
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        onClick={() => {
                          setTaggedMemberRefs((prev) => [...prev, member.ref]);
                          setMemberSearch('');
                        }}
                      >
                        + {member.name}
                      </button>
                    ))}
                    {memberMatches.length === 0 && <span role="status">Eşleşen kişi yok.</span>}
                    {memberMatches.length > 6 && <span>{memberMatches.length - 6} kişi daha; aramayı daraltın.</span>}
                  </div>
                )}
                {taggedMemberRefs.length > 0 && (
                  <div className={styles.pickList} role="group" aria-label="Etiketlenen kişiler">
                    {feed.taggableMembers
                      .filter((member) => taggedMemberRefs.includes(member.ref))
                      .map((member) => (
                        <button
                          key={member.ref}
                          type="button"
                          className={`btn btn-primary ${styles.btnSmall}`}
                          aria-label={`${member.name} etiketini kaldır`}
                          onClick={() => setTaggedMemberRefs((prev) => prev.filter((r) => r !== member.ref))}
                        >
                          {member.name} ×
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}

            {feed.taggableTeams.length > 0 && (
              <div className={`${styles.field} ${styles.fieldWide}`}>
                <span>Takım etiketle</span>
                <div className={styles.checkboxRow}>
                  {feed.taggableTeams.map((team) => (
                    <label key={team.id} className={styles.checkboxLabel}>
                      <input
                        type="checkbox"
                        checked={taggedTeamIds.includes(team.id)}
                        onChange={() =>
                          setTaggedTeamIds((prev) =>
                            prev.includes(team.id)
                              ? prev.filter((id) => id !== team.id)
                              : [...prev, team.id],
                          )
                        }
                      />
                      {team.name}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className={`${styles.actions} ${styles.fieldWide}`}>
              <button type="submit" className="btn btn-primary" disabled={posting || uploading}>
                {uploading ? 'Fotoğraf yükleniyor...' : posting ? 'Paylaşılıyor...' : 'Paylaş'}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className={styles.panel} aria-label="Paylaşım filtreleri">
        <form
          className={styles.formGrid}
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            void loadFeed({ album: albumFilter, from: dateFrom, to: dateTo, targetPage: 1 });
          }}
        >
          <label className={styles.field}>
            Albüm
            <select
              className={styles.select}
              value={albumFilter}
              onChange={(e) => setAlbumFilter(e.target.value)}
            >
              <option value="">Tümü</option>
              {feed.albums.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            {feed.albumsTruncated && <span role="status">En yeni 100 albüm seçeneği gösteriliyor.</span>}
          </label>
          <label className={styles.field}>
            Başlangıç tarihi
            <input
              className={styles.input}
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            Bitiş tarihi
            <input
              className={styles.input}
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </label>
          <div className={styles.actions} style={{ alignSelf: 'end' }}>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              Filtrele
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setAlbumFilter('');
                setDateFrom('');
                setDateTo('');
                setPage(1);
                void loadFeed({ album: '', from: '', to: '', targetPage: 1 });
              }}
            >
              Temizle
            </button>
          </div>
        </form>
      </section>

      {reportTarget && (
        <section className={styles.panel} aria-label="İçerik bildirimi">
          <h2 className={styles.subTitle}>İçeriği bildir</h2>
          <form className={styles.formGrid} onSubmit={submitReport}>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              Bildirim gerekçesi
              <textarea
                className={styles.textarea}
                maxLength={1000}
                required
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
              />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary">
                Bildirimi gönder
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setReportTarget(null);
                  setReportReason('');
                }}
              >
                Vazgeç
              </button>
            </div>
          </form>
        </section>
      )}

      <section className={styles.panel} aria-label="Paylaşım duvarı">
        {loading && <p className={styles.emptyState}>Yükleniyor...</p>}
        {!loading && feed.posts.length === 0 && (
          <p className={styles.emptyState}>Bu görünümde henüz paylaşım bulunmuyor.</p>
        )}
        <div className={styles.cardList}>
          {feed.posts.map((post) => (
            <article key={post.id} className={styles.card}>
              <div className={styles.headerRow}>
                <div className={styles.metaRow}>
                  <strong>{post.authorName}</strong>
                  <time dateTime={post.createdAt}>
                    {new Date(post.createdAt).toLocaleString('tr-TR', {
                      timeZone: 'Europe/Istanbul',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </time>
                  {post.album && <span className={styles.badge}>{post.album}</span>}
                  <span className={styles.badge}>
                    {post.visibility === 'public' ? 'Herkese açık' : 'Yalnız üyeler'}
                  </span>
                </div>
                <div className={styles.actions}>
                  {post.isTaggedMe && (
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => removeMyTag(post.id)}
                    >
                      Etiketimi kaldır
                    </button>
                  )}
                  {post.isOwn && (
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => deletePost(post.id)}
                    >
                      Sil
                    </button>
                  )}
                  {feed.canPost && (
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => setReportTarget({ type: 'post', id: post.id })}
                    >
                      Bildir
                    </button>
                  )}
                </div>
              </div>

              {post.caption && <p className={styles.bodyText}>{post.caption}</p>}

              {post.videoUrl && /^https:\/\//i.test(post.videoUrl) && (
                <p style={{ margin: 0 }}>
                  <a
                    className={styles.externalLink}
                    href={post.videoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Video bağlantısını yeni sekmede aç ↗
                  </a>
                </p>
              )}

              {post.photos.length > 0 && (
                <div className={styles.photoGrid}>
                  {post.photos.map((photo) => (
                    <a
                      key={photo.id}
                      href={photo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.photoItem}
                    >
                      <img
                        className={styles.photoImg}
                        src={photo.url}
                        alt={photo.originalName}
                        width={photo.width ?? 640}
                        height={photo.height ?? 480}
                        loading="lazy"
                      />
                    </a>
                  ))}
                </div>
              )}

              {(post.taggedUsers.length > 0 || post.taggedTeams.length > 0) && (
                <div className={styles.tagRow}>
                  {post.taggedUsers.map((u) => (
                    <span key={u.ref} className={`${styles.badge} ${styles.badgeAccent}`}>
                      @{u.name}
                    </span>
                  ))}
                  {post.taggedTeams.map((t) => (
                    <span key={t.id} className={styles.badge}>
                      #{t.name}
                    </span>
                  ))}
                </div>
              )}

              <div className={styles.actions}>
                {feed.canPost ? (
                  <button
                    type="button"
                    className={`btn ${post.isLikedByMe ? 'btn-primary' : 'btn-ghost'} ${styles.btnSmall}`}
                    onClick={() => toggleLike(post)}
                  >
                    {post.isLikedByMe ? 'Beğenildi' : 'Beğen'} ({post.likeCount})
                  </button>
                ) : (
                  <span className={styles.badge}>Beğeni: {post.likeCount}</span>
                )}
              </div>

              <div className={styles.commentList}>
                {post.comments.map((comment) => (
                  <div key={comment.id} className={styles.commentItem}>
                    <div className={styles.headerRow}>
                      <div className={styles.metaRow}>
                        <strong>{comment.authorName}</strong>
                        <time dateTime={comment.createdAt}>
                          {new Date(comment.createdAt).toLocaleString('tr-TR', {
                            timeZone: 'Europe/Istanbul',
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </time>
                      </div>
                      <div className={styles.actions}>
                        {comment.isOwn && (
                          <button
                            type="button"
                            className={`btn btn-ghost ${styles.btnSmall}`}
                            onClick={() => deleteComment(comment.id)}
                          >
                            Sil
                          </button>
                        )}
                        {feed.canPost && (
                          <button
                            type="button"
                            className={`btn btn-ghost ${styles.btnSmall}`}
                            onClick={() => setReportTarget({ type: 'comment', id: comment.id })}
                          >
                            Bildir
                          </button>
                        )}
                      </div>
                    </div>
                    <p className={styles.bodyText}>{comment.body}</p>
                  </div>
                ))}

                {feed.canPost && (
                  <div className={styles.actions}>
                    <input
                      className={styles.input}
                      style={{ flex: '1 1 200px' }}
                      type="text"
                      maxLength={2000}
                      placeholder="Yorum yazın..."
                      aria-label="Yorum yazın"
                      value={commentDrafts[post.id] ?? ''}
                      onChange={(e) =>
                        setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => submitComment(post.id)}
                    >
                      Yorum ekle
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>

        {totalPages > 1 && (
          <div className={styles.pagination}>
            <span className={styles.metaRow}>
              Sayfa {page} / {totalPages} ({feed.total} paylaşım)
            </span>
            <div className={styles.actions}>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={page <= 1 || loading}
                onClick={() => {
                  const next = page - 1;
                  setPage(next);
                  void loadFeed({ targetPage: next });
                }}
              >
                Önceki
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={page >= totalPages || loading}
                onClick={() => {
                  const next = page + 1;
                  setPage(next);
                  void loadFeed({ targetPage: next });
                }}
              >
                Sonraki
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
