// Write an email to one member, a selection, or everyone matching a filter; preview, then queue it.
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeCanvas } from 'qrcode.react';
import { supabase } from '../../../lib/supabase';
import { Modal } from '../../components/Modal';
import { TextArea, TextField } from '../../components/Field';
import { ImageField } from '../../components/ImageField';
import { Icon } from '../../components/Icon';
import { Tabs } from '../../components/Tabs';
import { Spinner } from '../../components/PageLoader';
import { useToast } from '../../components/Toast';
import { uploadImage } from '../../lib/upload';
import { adminError, memberIdsFor } from './memberFilter';
import type { Target } from './AssignModal';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text with blank-line paragraphs → simple HTML; {{name}} is filled per member by the mail worker. */
export function textToHtml(text: string) {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

type Invite = { url: string; qr: string };

/** Text, then the group invite, then the image; 508px is the width of the text column in the email layout. */
function campaignHtml(text: string, invite: Invite | null, image: string | null, alt: string) {
  const parts = text.trim() ? [textToHtml(text)] : [];
  if (invite) {
    // The button is for whoever reads on the phone, the code for whoever reads on a computer.
    parts.push(
      `<p style="margin:22px 0 0;text-align:center;"><a class="btn" href="${esc(invite.url)}">انضم إلى مجموعة الواتساب</a></p>`,
      `<p style="margin:18px 0 0;text-align:center;color:#6a6d60;font-size:14px;">أو امسح الباركود بكاميرا جوالك</p>`,
      `<p style="margin:8px 0 0;text-align:center;"><a href="${esc(invite.url)}"><img src="${esc(invite.qr)}" alt="باركود مجموعة الواتساب" width="200" height="200" style="display:block;width:200px;height:200px;margin:0 auto;border:0;"></a></p>`,
    );
  }
  if (image) {
    parts.push(`<p style="margin:18px 0 0;text-align:center;"><img src="${esc(image)}" alt="${esc(alt)}" width="508" style="display:block;width:100%;max-width:508px;height:auto;margin:0 auto;border:0;border-radius:14px;"></p>`);
  }
  return parts.join('\n');
}

const GREETING = 'أهلًا {{name}}،\n\n';

type Props = { open: boolean; onClose: () => void; target: Target | null; onDone?: () => void };

export function CampaignModal({ open, onClose, target, onDone }: Props) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(GREETING);
  const [image, setImage] = useState<string | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [inviting, setInviting] = useState(false);
  const qrRef = useRef<HTMLCanvasElement>(null);
  const [uploading, setUploading] = useState(false);
  const [view, setView] = useState<'write' | 'preview'>('write');
  const [busy, setBusy] = useState(false);
  // Errors show as a toast at the top of the screen, seen however far the form is scrolled.
  const setError = (text: string | null) => text && toast(text, 'error');

  useEffect(() => {
    if (open) {
      setView('write');
      setError(null);
    }
  }, [open]);

  const group = useQuery({
    queryKey: ['admin', 'settings', 'whatsapp'],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('app_settings').select('whatsapp_group_url').eq('id', 1).single();
      if (error) throw error;
      return data.whatsapp_group_url;
    },
  });
  const groupUrl = group.data ?? '';

  // Emails can't draw a QR code themselves: it is drawn here and uploaded as an image.
  const addInvite = async () => {
    if (group.isError) return setError('تعذّر تحميل رابط المجموعة، أعد تحميل الصفحة.');
    if (!groupUrl) return setError('أضف رابط مجموعة الواتساب من الإعدادات ← المرسل أولًا.');
    setInviting(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => qrRef.current!.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('qr');
      const qr = await uploadImage(new File([blob], 'qr.png', { type: 'image/png' }), 'emails');
      setInvite({ url: groupUrl, qr });
    } catch {
      setError('تعذّر تجهيز الباركود، حاول مرة أخرى.');
    } finally {
      setInviting(false);
    }
  };

  const valid = subject.trim().length > 0 && !uploading && !inviting && (!!image || !!invite || body.replace(GREETING.trim(), '').trim().length > 0);
  const html = campaignHtml(body, invite, image, subject.trim());

  const insertName = () => {
    const el = bodyRef.current;
    if (!el) return;
    const at = el.selectionStart ?? body.length;
    setBody(body.slice(0, at) + '{{name}}' + body.slice(el.selectionEnd ?? at));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at + 8, at + 8);
    });
  };

  const send = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const ids = target.ids ?? (await memberIdsFor(target.filter ?? {}));
      const { error } = await supabase.rpc('admin_create_campaign', {
        p_subject: subject.trim(),
        p_body_html: html,
        p_audience: target.label,
        p_member_ids: ids,
      });
      if (error) throw error;
      toast(`أُضيفت ${ids.length} رسالة إلى الطابور، وتبدأ في الوصول خلال 5 دقائق.`);
      queryClient.invalidateQueries({ queryKey: ['admin'] });
      setSubject('');
      setBody(GREETING);
      setImage(null);
      setInvite(null);
      onDone?.();
      onClose();
    } catch (err) {
      setError(adminError(err));
    } finally {
      setBusy(false);
    }
  };

  const count = target?.count ?? 0;
  return (
    <Modal
      open={open}
      wide
      icon="send"
      title="رسالة بريد جديدة"
      lead={<>إلى: <b>{target?.label}</b> ({count.toLocaleString('en-US')} عضو)</>}
      onClose={onClose}
      footer={
        <div className="ui-modal-actions">
          <span className="foot-note">
            <Icon name="info" />
            تُرسل عبر الطابور بحد 250 رسالة يوميًا.
          </span>
          {view === 'write' ? (
            <button type="button" className="btn btn-primary" onClick={() => setView('preview')} disabled={!valid}>
              <Icon name="eye" />
              معاينة
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={send} disabled={!valid || busy}>
              {busy ? <Spinner small /> : <><Icon name="send" />إرسال إلى {count.toLocaleString('en-US')} عضو</>}
            </button>
          )}
        </div>
      }
    >
      <div className="ui-form">
        <Tabs
          value={view}
          onChange={(v) => (v === 'preview' && !valid ? undefined : setView(v))}
          tabs={[
            { value: 'write', label: 'كتابة', icon: 'edit' },
            { value: 'preview', label: 'معاينة', icon: 'eye' },
          ]}
        />
        {view === 'write' ? (
          <>
            <TextField label="العنوان" icon="file" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} placeholder="مثال: عرض جديد لأعضاء دسمان" />
            <div className="ui-field">
              <TextArea
                ref={bodyRef}
                label="نص الرسالة"
                rows={9}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                hint="اترك سطرًا فارغًا بين الفقرات."
              />
              <div className="var-chips">
                <span>إدراج:</span>
                <button type="button" className="var-chip" onClick={insertName}>اسم العضو</button>
                {!invite && (
                  <button type="button" className="var-chip" onClick={addInvite} disabled={inviting || group.isLoading}>
                    {inviting ? 'جارٍ التجهيز…' : 'دعوة الواتساب'}
                  </button>
                )}
              </div>
              {groupUrl && <QRCodeCanvas ref={qrRef} value={groupUrl} size={600} level="M" marginSize={2} hidden style={{ display: 'none' }} />}
            </div>
            {invite && (
              <div className="mail-invite">
                <img src={invite.qr} alt="" />
                <span>
                  <strong>دعوة مجموعة الواتساب</strong>
                  <small>زر انضمام وباركود، تحت نص الرسالة.</small>
                </span>
                <button type="button" className="btn btn-xs btn-soft btn-danger-text" onClick={() => setInvite(null)}><Icon name="trash" />إزالة</button>
              </div>
            )}
            <ImageField label="صورة (اختيارية)" folder="emails" value={image} onChange={setImage} onBusy={setUploading} hint="تظهر في آخر الرسالة." />
          </>
        ) : (
          <div className="mail-preview">
            <div className="mail-preview-head">
              <span className="avatar">د</span>
              <span>
                <strong>دسمان</strong>
                <small dir="ltr">dasman@the-luxury-club.com</small>
              </span>
            </div>
            <div className="mail-preview-subject">{subject}</div>
            <div className="mail-preview-body" dangerouslySetInnerHTML={{ __html: html.replace(/\{\{name\}\}/g, 'محمد') }} />
            <p className="ui-hint">المعاينة باسم تجريبي، وكل عضو يرى اسمه.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
