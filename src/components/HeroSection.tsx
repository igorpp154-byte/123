import { ArrowDownRight, Play } from 'lucide-react';

interface HeroSectionProps {
  onStartDrawing: () => void;
  onOpenTutorial: () => void;
}

export function HeroSection({
  onStartDrawing,
  onOpenTutorial,
}: HeroSectionProps) {
  return (
    <section id="top" className="pt-8 pb-12 sm:pt-12 sm:pb-16 border-b border-[#DCE2D8]">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <p className="text-xs font-medium tracking-wide text-[#4A5850] mb-4">
                Автоматический полив · Новосибирск и область · Гарантия 5 лет
              </p>

              <h1
                className="font-display font-bold tracking-tight text-[#141C18] leading-[1.08] mb-5"
                style={{
                  fontSize: 'clamp(2.15rem, 3.8vw, 3.45rem)',
                  textWrap: 'balance',
                }}
              >
                Проектирование автополива под точную геометрию вашего газона
              </h1>

              <p className="text-base sm:text-[17px] leading-relaxed text-[#425048] max-w-xl mb-8">
                Начертите контур участка на интерактивном плане сверху прямо на сайте:
                программа автоматически проставит размеры сторон в метрах, вычислит площадь
                орошения и рассчитает ориентировочную схему дождевателей.
              </p>

              <div className="flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  onClick={onStartDrawing}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
                >
                  <span>Начертить план газона</span>
                  <ArrowDownRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onOpenTutorial}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#15803D] underline underline-offset-4 decoration-[#86EFAC] hover:decoration-[#15803D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Видеоинструкция · 6 шагов</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-6 pt-8 mt-8 border-t border-[#DCE2D8]">
              <div>
                <div className="font-mono-tech text-xl sm:text-2xl font-semibold text-[#141C18]">
                  0.1 м
                </div>
                <div className="text-xs sm:text-sm text-[#57665E] mt-1">
                  Точность привязки размеров
                </div>
              </div>
              <div>
                <div className="font-mono-tech text-xl sm:text-2xl font-semibold text-[#141C18]">
                  100%
                </div>
                <div className="text-xs sm:text-sm text-[#57665E] mt-1">
                  Перекрытие зон «голова к голове»
                </div>
              </div>
              <div>
                <div className="font-mono-tech text-xl sm:text-2xl font-semibold text-[#141C18]">
                  до 35%
                </div>
                <div className="text-xs sm:text-sm text-[#57665E] mt-1">
                  Экономия воды с погодным датчиком
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[300px] sm:min-h-[380px] lg:min-h-[460px] rounded-xl overflow-hidden border border-[#DCE2D8] bg-[#E6EBE3]">
              <img
                src="/src/assets/images/hero_irrigation_lawn_1797501487142.jpg"
                alt="Утренний автоматический полив газона выдвижными роторными дождевателями"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6 bg-gradient-to-t from-black/80 via-black/35 to-transparent text-white">
                <p className="text-xs text-white/80 mb-1">
                  Роторные и веерные дождеватели · Скрытая прокладка труб ПНД
                </p>
                <p className="text-sm sm:text-base font-medium">
                  Оборудование убрано под землю и поднимается только на время полива
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
