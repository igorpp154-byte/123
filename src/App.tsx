import { AlertTriangle, Play, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EngineeringSection } from './components/EngineeringSection';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { LawnPlanner } from './components/LawnPlanner';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { QuoteSection } from './components/QuoteSection';
import { VideoTutorialModal } from './components/VideoTutorialModal';
import { LawnShape } from './types/planner';
import { calculateSiteSummary, FIELD_PRESETS } from './utils/geometry';

const STORAGE_KEY = 'aquagrid_lawn_plan_v1';

interface StoredPlan {
  fieldSize: { width: number; height: number };
  shapes: LawnShape[];
}

function loadInitialPlan(): StoredPlan {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredPlan;
      if (
        parsed &&
        parsed.fieldSize &&
        typeof parsed.fieldSize.width === 'number' &&
        Array.isArray(parsed.shapes)
      ) {
        return parsed;
      }
    }
  } catch {
    // Fallback to default preset
  }
  const initialPreset = FIELD_PRESETS[0];
  return {
    fieldSize: {
      width: initialPreset.fieldWidth,
      height: initialPreset.fieldHeight,
    },
    shapes: JSON.parse(JSON.stringify(initialPreset.shapes)) as LawnShape[],
  };
}

export default function App() {
  const [initial] = useState<StoredPlan>(() => loadInitialPlan());
  const [shapes, setShapes] = useState<LawnShape[]>(initial.shapes);
  const [fieldSize, setFieldSize] = useState<{ width: number; height: number }>(
    initial.fieldSize
  );
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [emptyPlanReminderOpen, setEmptyPlanReminderOpen] = useState(false);
  const exportPngRef = useRef<(() => Promise<Blob | null>) | null>(null);

  const registerExportPng = useCallback(
    (exporter: (() => Promise<Blob | null>) | null) => {
      exportPngRef.current = exporter;
    },
    []
  );

  const getPlanPngBlob = useCallback(async (): Promise<Blob | null> => {
    if (!exportPngRef.current) return null;
    return exportPngRef.current();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ fieldSize, shapes })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [fieldSize, shapes]);

  const summary = useMemo(() => calculateSiteSummary(shapes), [shapes]);
  const hasLawnDrawing =
    summary.netLawnArea > 0 && shapes.some((s) => s.zoneType === 'lawn');

  useEffect(() => {
    if (hasLawnDrawing && emptyPlanReminderOpen) {
      setEmptyPlanReminderOpen(false);
    }
  }, [hasLawnDrawing, emptyPlanReminderOpen]);

  useEffect(() => {
    if (!emptyPlanReminderOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEmptyPlanReminderOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [emptyPlanReminderOpen]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleAttemptQuoteNavigation = () => {
    if (!hasLawnDrawing) {
      scrollToSection('planner');
      setEmptyPlanReminderOpen(true);
      return;
    }
    scrollToSection('quote');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8F6] text-[#141C18]">
      <Header onNavigateQuote={handleAttemptQuoteNavigation} />

      <main className="flex-1">
        <HeroSection
          onStartDrawing={() => scrollToSection('planner')}
          onOpenTutorial={() => setTutorialOpen(true)}
        />

        <LawnPlanner
          shapes={shapes}
          onChangeShapes={setShapes}
          fieldSize={fieldSize}
          onChangeFieldSize={setFieldSize}
          summary={summary}
          onAttachToQuote={handleAttemptQuoteNavigation}
          onOpenTutorial={() => setTutorialOpen(true)}
          onRegisterExportPng={registerExportPng}
        />

        <EngineeringSection />

        <QuoteSection
          shapes={shapes}
          fieldSize={fieldSize}
          summary={summary}
          getPlanPngBlob={getPlanPngBlob}
          onOpenPrivacyPolicy={() => setPrivacyOpen(true)}
          onGoToPlanner={() => {
            scrollToSection('planner');
          }}
        />
      </main>

      <Footer onOpenPrivacyPolicy={() => setPrivacyOpen(true)} />

      <VideoTutorialModal
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        onStartDrawing={() => {
          setTutorialOpen(false);
          scrollToSection('planner');
        }}
      />

      <PrivacyPolicyModal
        isOpen={privacyOpen}
        onClose={() => setPrivacyOpen(false)}
      />

      {emptyPlanReminderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141C18]/55 backdrop-blur-xs p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="empty-plan-reminder-title"
          onClick={() => setEmptyPlanReminderOpen(false)}
        >
          <div
            className="bg-[#FCFDFB] border border-[#DCE2D8] rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-[#FEF3C7] border border-[#FCD34D] flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5 text-[#B45309]" />
                  </div>
                  <div>
                    <h2
                      id="empty-plan-reminder-title"
                      className="font-display text-lg sm:text-xl font-bold text-[#141C18] leading-snug"
                    >
                      Сначала нарисуйте проект
                    </h2>
                    <p className="text-sm text-[#4A5850] mt-1 leading-relaxed">
                      На холсте пока нет контура газона. Нарисуйте участок (или
                      выберите готовый шаблон) — пустой чертёж нельзя отправить
                      на расчёт.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEmptyPlanReminderOpen(false)}
                  aria-label="Закрыть напоминание"
                  className="p-1.5 rounded-lg text-[#57665E] hover:bg-[#EEF1EC] hover:text-[#141C18] transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setEmptyPlanReminderOpen(false);
                    scrollToSection('planner');
                  }}
                  className="flex-1 px-4 py-2.5 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer"
                >
                  Нарисовать участок
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmptyPlanReminderOpen(false);
                    setTutorialOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#14532D] bg-[#EEF7F1] border border-[#86EFAC] hover:bg-[#DCFCE7] rounded-lg transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Видеоинструкция</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
