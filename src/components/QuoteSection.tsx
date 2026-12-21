import { AlertTriangle, CheckCircle2, Globe, Loader2, Mail, MapPin, Phone } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { LawnShape, SiteSummary } from '../types/planner';
import { QuoteVideoSection } from './QuoteVideoSection';
import {
  buildTreeCanopyPath,
  formatArea,
  formatMeters,
  getEffectiveShapeArea,
  polygonToSvgPath,
  rectToPoints,
  roundTo,
  shapeEdges,
} from '../utils/geometry';

interface QuoteSectionProps {
  shapes: LawnShape[];
  fieldSize: { width: number; height: number };
  summary: SiteSummary;
  getPlanPngBlob?: () => Promise<Blob | null>;
  onOpenPrivacyPolicy: () => void;
  onGoToPlanner: () => void;
}

const ALLOWED_TILDA_ORIGINS = ['https://avpoliv.ru', 'https://www.avpoliv.ru'];

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(blob);
  });
}

export function QuoteSection({
  shapes,
  fieldSize,
  summary,
  getPlanPngBlob,
  onOpenPrivacyPolicy,
  onGoToPlanner,
}: QuoteSectionProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [waterSource, setWaterSource] = useState('Скважина');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submittedNote, setSubmittedNote] = useState<string | null>(null);

  const tildaOriginRef = useRef<string | null>(null);
  const pendingTildaRequestsRef = useRef<
    Map<
      string,
      (res: {
        ok: boolean;
        error?: string;
        fileUploaded?: boolean;
        reason?: string;
      }) => void
    >
  >(new Map());

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return;

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      if (!ALLOWED_TILDA_ORIGINS.includes(event.origin)) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'AVPOLIV_BRIDGE_PONG') {
        tildaOriginRef.current = event.origin;
        return;
      }

      if (
        data.type === 'AVPOLIV_SUBMIT_RESULT' &&
        typeof data.requestId === 'string'
      ) {
        const resolver = pendingTildaRequestsRef.current.get(data.requestId);
        if (resolver) {
          pendingTildaRequestsRef.current.delete(data.requestId);
          resolver({
            ok: Boolean(data.ok),
            error: typeof data.error === 'string' ? data.error : undefined,
            fileUploaded: Boolean(data.fileUploaded),
            reason: typeof data.reason === 'string' ? data.reason : undefined,
          });
        }
      }
    };

    window.addEventListener('message', handleMessage);

    // Ping allowed parent origins to detect the Tilda T123 bridge on avpoliv.ru
    let refOrigin: string | null = null;
    try {
      if (document.referrer) {
        const parsed = new URL(document.referrer).origin;
        if (ALLOWED_TILDA_ORIGINS.includes(parsed)) {
          refOrigin = parsed;
        }
      }
    } catch {
      // Ignore invalid referrer
    }

    const targets = refOrigin ? [refOrigin] : ALLOWED_TILDA_ORIGINS;
    const sendPing = () => {
      if (tildaOriginRef.current) return;
      for (const target of targets) {
        try {
          window.parent.postMessage({ type: 'AVPOLIV_BRIDGE_PING' }, target);
        } catch {
          // Ignore cross-origin postMessage restriction
        }
      }
    };

    sendPing();
    const retryTimers = [500, 1500, 3000].map((delay) =>
      window.setTimeout(sendPing, delay)
    );

    return () => {
      retryTimers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  const hasLawnDrawing =
    summary.netLawnArea > 0 && shapes.some((s) => s.zoneType === 'lawn');

  useEffect(() => {
    if (hasLawnDrawing && error?.includes('пустой холст')) {
      setError(null);
    }
  }, [hasLawnDrawing, error]);

  const shapeSummaries = shapes.map((s) => {
    const edges =
      s.kind === 'rect'
        ? shapeEdges({
            ...s,
            kind: 'polygon',
            points: rectToPoints(s),
          })
        : s.kind === 'polygon'
          ? shapeEdges(s)
          : [];
    const dimText =
      s.kind === 'rect'
        ? `${formatMeters(s.width)} × ${formatMeters(s.height)}`
        : s.kind === 'circle'
          ? `R ${formatMeters(s.radius)}`
          : s.kind === 'tree'
            ? `Крона Ø ${formatMeters(s.radius * 2)}`
            : `${edges.length} сторон (${edges
                .slice(0, 6)
                .map((e) => formatMeters(e.length))
                .join(' · ')}${edges.length > 6 ? '…' : ''})`;
    return `${s.name}: ${dimText} · ${formatArea(getEffectiveShapeArea(s, shapes))}`;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!hasLawnDrawing) {
      setError(
        'Сначала нарисуйте проект газона в конструкторе — пустой холст нельзя отправить на расчёт.'
      );
      return;
    }
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const digits = trimmedPhone.replace(/\D/g, '');
    if (trimmedName.length < 2) {
      setError('Укажите ваше имя (минимум 2 символа).');
      return;
    }
    if (digits.length < 10) {
      setError('Введите корректный номер телефона для связи.');
      return;
    }

    setError(null);
    setSubmittedNote(null);
    setSubmitting(true);

    try {
      const sotki = roundTo(summary.netLawnArea / 100, 2);
      const rotaryCount = summary.sprinklers.filter(
        (sp) => sp.kind === 'rotary'
      ).length;
      const sprayCount = summary.sprinklers.length - rotaryCount;

      // Primary path when embedded on avpoliv.ru with the Tilda BF204N T123 bridge
      if (
        typeof window !== 'undefined' &&
        window.parent !== window &&
        tildaOriginRef.current
      ) {
        const targetOrigin = tildaOriginRef.current;
        const commentsText = [
          `Источник воды: ${waterSource}`,
          comment.trim() ? `Комментарий: ${comment.trim()}` : '',
          `Чистая площадь полива: ${summary.netLawnArea} м² (${sotki} сот.)`,
          `Суммарный периметр: ${summary.totalPerimeter} м`,
          `Дождеватели: ${summary.sprinklers.length} шт. (${summary.zonesCount} зон · роторных: ${rotaryCount}, веерных: ${sprayCount})`,
          `Расход воды: ${summary.flowRateM3h} м³/ч`,
          `Размер холста: ${fieldSize.width} × ${fieldSize.height} м`,
          shapeSummaries.length > 0
            ? `Контуры: ${shapeSummaries.join(' | ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        let fileDataUrl: string | undefined;
        let filename: string | undefined;
        if (getPlanPngBlob) {
          try {
            const pngBlob = await getPlanPngBlob();
            if (pngBlob) {
              fileDataUrl = await blobToDataUrl(pngBlob);
              filename = `plan-gazona-${summary.netLawnArea}m2.png`;
            }
          } catch {
            // Continue sending lead text even if canvas capture fails
          }
        }

        const requestId = `avp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const tildaResult = await new Promise<{
          ok: boolean;
          error?: string;
          fileUploaded?: boolean;
          reason?: string;
        }>((resolve) => {
          const timer = window.setTimeout(() => {
            pendingTildaRequestsRef.current.delete(requestId);
            resolve({
              ok: false,
              error:
                'Форма на странице avpoliv.ru не ответила вовремя. Попробуйте ещё раз.',
            });
          }, 30000);

          pendingTildaRequestsRef.current.set(requestId, (res) => {
            window.clearTimeout(timer);
            resolve(res);
          });

          window.parent.postMessage(
            {
              type: 'AVPOLIV_SUBMIT_LEAD',
              requestId,
              payload: {
                name: trimmedName,
                phone: trimmedPhone,
                comments: commentsText,
                filename,
                mimeType: 'image/png',
                fileDataUrl,
              },
            },
            targetOrigin
          );
        });

        if (tildaResult.ok) {
          setSubmitted(true);
          if (tildaResult.fileUploaded) {
            setSubmittedNote(
              'Чертёж в формате PNG автоматически прикреплён к заявке.'
            );
          } else if (tildaResult.reason === 'upwidget_key_missing') {
            setSubmittedNote(
              'Заявка с параметрами расчёта отправлена (для автоприкрепления файла в Тильде нужно указать ключ виджета загрузки).'
            );
          }
          return;
        }

        setError(
          tildaResult.error ||
            'Не удалось отправить заявку через форму сайта. Проверьте настройки формы на странице.'
        );
        return;
      }

      const customApi = (
        import.meta.env.VITE_LEADS_API_URL as string | undefined
      )?.trim();
      const isStaticHost =
        typeof window !== 'undefined' &&
        (window.location.hostname.endsWith('github.io') ||
          window.location.protocol === 'file:');

      let shouldFallbackToStaticRelay = isStaticHost && !customApi;

      if (!shouldFallbackToStaticRelay) {
        const endpoint = customApi
          ? `${customApi.replace(/\/$/, '')}/api/quote-request`
          : '/api/quote-request';

        try {
          const apiRes = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: trimmedName,
              phone: trimmedPhone,
              waterSource,
              comment: comment.trim(),
              fieldSize,
              shapes,
            }),
          });

          const apiData = (await apiRes.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
            code?: string;
          };

          if (apiRes.ok && apiData.ok) {
            setSubmitted(true);
            return;
          }

          if (
            apiRes.status === 400 ||
            apiRes.status === 429
          ) {
            setError(
              apiData.error ||
                'Не удалось отправить заявку. Проверьте заполненные поля.'
            );
            return;
          }

          // Fallback to static FormSubmit relay if SMTP isn't configured or endpoint isn't mounted
          if (
            apiRes.status === 503 ||
            apiRes.status === 404 ||
            apiRes.status === 405 ||
            apiData.code === 'SMTP_NOT_CONFIGURED' ||
            apiData.code === 'SMTP_SEND_FAILED'
          ) {
            shouldFallbackToStaticRelay = true;
          } else {
            shouldFallbackToStaticRelay = true;
          }
        } catch {
          shouldFallbackToStaticRelay = true;
        }
      }

      if (shouldFallbackToStaticRelay) {
        const relayRes = await fetch(
          'https://formsubmit.co/ajax/avpoliv@mail.ru',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              _subject: `Заявка AVpoliv.ru — ${trimmedName} (${summary.netLawnArea} м²)`,
              _template: 'table',
              Имя: trimmedName,
              Телефон: trimmedPhone,
              Источник_водоснабжения: waterSource,
              Комментарий: comment.trim() || '—',
              Чистая_площадь_полива: `${summary.netLawnArea} м² (${sotki} сот.)`,
              Суммарный_периметр: `${summary.totalPerimeter} м`,
              Дождеватели: `${summary.sprinklers.length} шт. (${summary.zonesCount} зон · роторных: ${rotaryCount}, веерных: ${sprayCount})`,
              Расход_воды: `${summary.flowRateM3h} м³/ч`,
              Размер_холста: `${fieldSize.width} × ${fieldSize.height} м`,
              Контуры_на_чертеже: shapeSummaries.join(' | '),
            }),
          }
        );

        const relayData = (await relayRes.json().catch(() => ({}))) as {
          success?: boolean | string;
          message?: string;
        };

        if (
          relayRes.ok &&
          (relayData.success === true || relayData.success === 'true')
        ) {
          setSubmitted(true);
          return;
        }

        if (
          typeof relayData.message === 'string' &&
          /activat/i.test(relayData.message)
        ) {
          setError(
            'На почту avpoliv@mail.ru отправлено письмо для однократной активации формы. Откройте его, нажмите «Activate Form», после чего все заявки будут приходить автоматически.'
          );
          return;
        }

        throw new Error(relayData.message || 'Relay failed');
      }
    } catch {
      setError(
        'Не удалось отправить заявку автоматически. Попробуйте ещё раз или отправьте запрос напрямую на avpoliv@mail.ru.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const focusQuoteForm = () => {
    const el = nameInputRef.current;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => el.focus(), 250);
    }
  };

  return (
    <section id="quote" className="py-14 sm:py-20 bg-white">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8">
        <QuoteVideoSection summary={summary} onFocusForm={focusQuoteForm} />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Attached Drawn Plan Preview */}
          <div className="lg:col-span-5 bg-[#F7F8F6] border border-[#DCE2D8] rounded-xl p-6">
            <p className="text-xs font-medium text-[#15803D] mb-1.5">
              Прикреплённый план участка
            </p>
            <h3 className="font-display text-xl font-bold text-[#141C18] mb-4">
              Ваш чертёж газона для расчёта сметы
            </h3>

            {/* Mini Vector Thumbnail */}
            <div className="bg-white border border-[#DCE2D8] rounded-lg p-3 mb-4">
              {!hasLawnDrawing ? (
                <div className="h-44 flex flex-col items-center justify-center text-center px-4 gap-2.5 bg-[#FFFBEB] border border-dashed border-[#FCD34D] rounded-md">
                  <AlertTriangle className="w-6 h-6 text-[#B45309]" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[#92400E]">
                      Холст пока пуст
                    </p>
                    <p className="text-xs text-[#92400E]/90 leading-snug">
                      Нарисуйте план газона в конструкторе, чтобы отправить его
                      на расчёт
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onGoToPlanner}
                    className="mt-1 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-md transition-colors cursor-pointer"
                  >
                    Перейти к конструктору
                  </button>
                </div>
              ) : (
              <svg
                viewBox={`0 0 ${fieldSize.width} ${fieldSize.height}`}
                className="w-full h-44"
              >
                <rect
                  x={0}
                  y={0}
                  width={fieldSize.width}
                  height={fieldSize.height}
                  fill="#FCFDFB"
                  stroke="#E2E7DF"
                  strokeWidth={0.15}
                />
                {[...shapes]
                  .sort((a, b) => {
                    const rank = { lawn: 0, obstacle: 1, tree: 2 };
                    return rank[a.zoneType] - rank[b.zoneType];
                  })
                  .map((s) => {
                    const isObs = s.zoneType === 'obstacle';
                    const fill = isObs
                      ? '#CBD5E1'
                      : 'rgba(21, 128, 61, 0.22)';
                    const stroke = isObs ? '#475569' : '#15803D';

                    if (s.kind === 'rect') {
                      return (
                        <rect
                          key={s.id}
                          x={s.x}
                          y={s.y}
                          width={s.width}
                          height={s.height}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={0.2}
                        />
                      );
                    }
                    if (s.kind === 'circle') {
                      return (
                        <circle
                          key={s.id}
                          cx={s.cx}
                          cy={s.cy}
                          r={s.radius}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={0.2}
                        />
                      );
                    }
                    if (s.kind === 'tree') {
                      return (
                        <g key={s.id}>
                          <path
                            d={buildTreeCanopyPath(s.cx, s.cy, s.radius)}
                            fill="rgba(22, 163, 74, 0.22)"
                            stroke="#166534"
                            strokeWidth={0.2}
                          />
                          <circle
                            cx={s.cx}
                            cy={s.cy}
                            r={Math.max(0.14, Math.min(0.32, s.radius * 0.12))}
                            fill="#78350F"
                          />
                        </g>
                      );
                    }
                    const d = polygonToSvgPath(s.points, s.edgeCurves);
                    return (
                      <path
                        key={s.id}
                        d={d}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={0.2}
                        strokeLinejoin="round"
                      />
                    );
                  })}
              </svg>
              )}
            </div>

            {/* Attached Dimensions Table */}
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1.5 border-b border-[#DCE2D8]">
                <span className="text-[#57665E]">Чистая площадь полива</span>
                <span className="font-mono-tech font-semibold text-[#141C18]">
                  {summary.netLawnArea} м²
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DCE2D8]">
                <span className="text-[#57665E]">Суммарный периметр</span>
                <span className="font-mono-tech font-semibold text-[#141C18]">
                  {summary.totalPerimeter} м
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#DCE2D8]">
                <span className="text-[#57665E]">Предварительно дождевателей</span>
                <span className="font-mono-tech font-semibold text-[#141C18]">
                  {summary.sprinklers.length} шт. ({summary.zonesCount} зон)
                </span>
              </div>

              {shapes.length > 0 && (
                <div className="pt-2">
                  <div className="text-[11px] font-medium text-[#57665E] mb-1.5">
                    Контуры на чертеже:
                  </div>
                  <ul className="space-y-1.5 max-h-32 overflow-y-auto">
                    {shapes.map((s) => {
                      const edges =
                        s.kind === 'rect'
                          ? shapeEdges({
                              ...s,
                              kind: 'polygon',
                              points: rectToPoints(s),
                            })
                          : s.kind === 'polygon'
                            ? shapeEdges(s)
                            : [];
                      const dimText =
                        s.kind === 'rect'
                          ? `${formatMeters(s.width)} × ${formatMeters(s.height)}`
                          : s.kind === 'circle'
                            ? `R ${formatMeters(s.radius)}`
                            : s.kind === 'tree'
                              ? `Крона Ø ${formatMeters(s.radius * 2)}`
                              : `${edges.length} сторон (${edges
                                  .slice(0, 4)
                                  .map((e) => formatMeters(e.length))
                                  .join(' · ')}${edges.length > 4 ? '…' : ''})`;
                      return (
                        <li
                          key={s.id}
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="text-[#2F3B34] truncate">
                            {s.name}
                          </span>
                          <span className="font-mono-tech text-[#57665E] shrink-0">
                            {dimText} · {formatArea(getEffectiveShapeArea(s, shapes))}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {/* Lead Form */}
          <div className="lg:col-span-7">
            <h2
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#141C18] mb-3"
              style={{ textWrap: 'balance' }}
            >
              Получите спецификацию оборудования и смету по вашему чертежу
            </h2>
            <p className="text-sm sm:text-base text-[#425048] mb-5 max-w-xl">
              Инженер проверит гидравлику, подберёт форсунки под напор вашего
              водоисточника и подготовит точное предложение в течение рабочего дня.
            </p>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pb-6 mb-6 border-b border-[#DCE2D8] text-sm">
              <span className="inline-flex items-center gap-1.5 text-[#35423B]">
                <MapPin className="w-4 h-4 text-[#15803D] shrink-0" />
                г. Новосибирск
              </span>
              <a
                href="tel:+79831255335"
                className="inline-flex items-center gap-1.5 font-mono-tech font-semibold text-[#141C18] hover:text-[#15803D] transition-colors whitespace-nowrap"
              >
                <Phone className="w-4 h-4 text-[#15803D] shrink-0" />
                т. +7 983 125 53 35
              </a>
              <a
                href="https://avpoliv.ru"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-[#15803D] shrink-0" />
                avpoliv.ru
              </a>
              <a
                href="mailto:avpoliv@mail.ru"
                className="inline-flex items-center gap-1.5 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
              >
                <Mail className="w-4 h-4 text-[#15803D] shrink-0" />
                avpoliv@mail.ru
              </a>
            </div>

            {submitted ? (
              <div className="border border-[#86EFAC] bg-[#F0FDF4] rounded-xl p-6 sm:p-8">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-[#15803D] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#14532D] mb-1">
                      Заявка и чертёж газона приняты
                    </h3>
                    <p className="text-sm text-[#166534] leading-relaxed mb-4">
                      Мы передали схему площадью{' '}
                      <span className="font-mono-tech font-semibold">
                        {summary.netLawnArea} м²
                      </span>{' '}
                      ({summary.sprinklers.length} дождевателей) инженеру.
                      Свяжемся с вами по номеру {phone} в ближайшее время.
                    </p>
                    {submittedNote && (
                      <p className="text-xs text-[#15803D] font-medium mb-4">
                        {submittedNote}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setSubmitted(false)}
                      className="px-4 py-2 text-xs font-medium text-[#14532D] bg-white border border-[#86EFAC] rounded-lg hover:bg-[#DCFCE7] transition-colors cursor-pointer"
                    >
                      Отправить ещё одну заявку
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="quote-name"
                      className="block text-xs font-medium text-[#2F3B34] mb-1.5"
                    >
                      Ваше имя
                    </label>
                    <input
                      ref={nameInputRef}
                      id="quote-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Алексей"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#DCE2D8] bg-[#FCFDFB] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="quote-phone"
                      className="block text-xs font-medium text-[#2F3B34] mb-1.5"
                    >
                      Телефон для связи
                    </label>
                    <input
                      id="quote-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+7 (999) 000-00-00"
                      className="w-full px-3.5 py-2.5 text-sm font-mono-tech rounded-lg border border-[#DCE2D8] bg-[#FCFDFB] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#2F3B34] mb-1.5">
                    Источник водоснабжения
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {['Скважина', 'Водопровод', 'Накопительная ёмкость'].map(
                      (src) => (
                        <button
                          key={src}
                          type="button"
                          onClick={() => setWaterSource(src)}
                          className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                            waterSource === src
                              ? 'bg-[#141C18] text-white border-[#141C18]'
                              : 'bg-[#FCFDFB] text-[#2F3B34] border-[#DCE2D8] hover:bg-[#EEF1EC]'
                          }`}
                        >
                          {src}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="quote-comment"
                    className="block text-xs font-medium text-[#2F3B34] mb-1.5"
                  >
                    Комментарий к участку (необязательно)
                  </label>
                  <textarea
                    id="quote-comment"
                    rows={3}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Например: газон уже уложен, есть перепад высот около террасы"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#DCE2D8] bg-[#FCFDFB] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                  />
                </div>

                {error && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#991B1B]"
                    role="alert"
                  >
                    <span>{error}</span>
                    {!hasLawnDrawing && (
                      <button
                        type="button"
                        onClick={onGoToPlanner}
                        className="px-2.5 py-1 rounded bg-[#15803D] text-white font-semibold hover:bg-[#166534] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Нарисовать проект
                      </button>
                    )}
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-4">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] disabled:opacity-65 disabled:cursor-wait rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {submitting && (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    )}
                    <span>
                      {submitting
                        ? 'Отправляем заявку...'
                        : 'Получить расчёт с чертежом'}
                    </span>
                  </button>
                  <span className="text-xs text-[#57665E]">
                    Заявка и параметры чертежа придут на почту{' '}
                    <span className="font-mono-tech font-medium text-[#2F3B34]">
                      avpoliv@mail.ru
                    </span>
                  </span>
                </div>
                <p className="text-xs text-[#57665E]">
                  Отправляя заявку, вы соглашаетесь с{' '}
                  <button
                    type="button"
                    onClick={onOpenPrivacyPolicy}
                    className="text-[#15803D] hover:underline underline-offset-2 cursor-pointer"
                  >
                    политикой конфиденциальности
                  </button>
                  .
                </p>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
