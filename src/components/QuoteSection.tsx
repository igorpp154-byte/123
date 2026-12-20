import { AlertTriangle, CheckCircle2, Globe, Mail, MapPin, Phone } from 'lucide-react';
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
  shapeEdges,
} from '../utils/geometry';

interface QuoteSectionProps {
  shapes: LawnShape[];
  fieldSize: { width: number; height: number };
  summary: SiteSummary;
  onOpenPrivacyPolicy: () => void;
  onGoToPlanner: () => void;
}

export function QuoteSection({
  shapes,
  fieldSize,
  summary,
  onOpenPrivacyPolicy,
  onGoToPlanner,
}: QuoteSectionProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [waterSource, setWaterSource] = useState('Скважина');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const hasLawnDrawing =
    summary.netLawnArea > 0 && shapes.some((s) => s.zoneType === 'lawn');

  useEffect(() => {
    if (hasLawnDrawing && error?.includes('пустой холст')) {
      setError(null);
    }
  }, [hasLawnDrawing, error]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasLawnDrawing) {
      setError(
        'Сначала нарисуйте проект газона в конструкторе — пустой холст нельзя отправить на расчёт.'
      );
      return;
    }
    const trimmedName = name.trim();
    const digits = phone.replace(/\D/g, '');
    if (trimmedName.length < 2) {
      setError('Укажите ваше имя (минимум 2 символа).');
      return;
    }
    if (digits.length < 10) {
      setError('Введите корректный номер телефона для связи.');
      return;
    }
    setError(null);
    setSubmitted(true);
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
                    className="px-6 py-3 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Получить расчёт с чертежом
                  </button>
                  <span className="text-xs text-[#57665E]">
                    Бесплатный расчёт по вашему эскизу за 1 рабочий день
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
