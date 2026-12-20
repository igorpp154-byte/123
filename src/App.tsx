import { useEffect, useMemo, useState } from 'react';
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

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8F6] text-[#141C18]">
      <Header onNavigateQuote={() => scrollToSection('quote')} />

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
          onAttachToQuote={() => scrollToSection('quote')}
          onOpenTutorial={() => setTutorialOpen(true)}
        />

        <EngineeringSection />

        <QuoteSection
          shapes={shapes}
          fieldSize={fieldSize}
          summary={summary}
          onOpenPrivacyPolicy={() => setPrivacyOpen(true)}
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
    </div>
  );
}
