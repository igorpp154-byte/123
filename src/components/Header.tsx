import { ArrowLeft, Globe, Mail, MapPin, Menu, Phone, X } from 'lucide-react';
import { useState } from 'react';
import { BrandName } from './BrandName';

interface HeaderProps {
  onNavigateQuote: () => void;
}

export function Header({ onNavigateQuote }: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 bg-[#F7F8F6]/95 backdrop-blur-sm border-b border-[#DCE2D8]">
      <div className="max-w-[1480px] mx-auto px-4 sm:px-6 lg:px-8 h-24 flex items-center justify-between gap-4 xl:gap-8">
        <a
          href="#top"
          className="inline-flex items-center gap-3 sm:gap-3.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#141C18] whitespace-nowrap shrink-0"
        >
          <img
            src="/assets/aistudio/mjf_1a53acd2.jpg"
            alt=""
            aria-hidden="true"
            className="w-14 h-14 sm:w-16 sm:h-16 object-contain mix-blend-multiply shrink-0"
          />
          <BrandName />
        </a>

        <nav className="hidden md:flex items-center gap-4 lg:gap-6 xl:gap-8 text-base lg:text-lg font-medium text-[#4A5850]">
          <a
            href="https://avpoliv.ru/"
            target="_top"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#C6D1C2] bg-white text-[#141C18] hover:border-[#15803D] hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>На главную</span>
          </a>
          <a
            href="#planner"
            className="hover:text-[#141C18] transition-colors whitespace-nowrap shrink-0"
          >
            Конструктор
          </a>
          <a
            href="#solutions"
            className="hover:text-[#141C18] transition-colors whitespace-nowrap shrink-0"
          >
            Инжиниринг
          </a>
          <a
            href="#quote"
            className="hover:text-[#141C18] transition-colors whitespace-nowrap shrink-0"
          >
            Заявка
          </a>
        </nav>

        <div className="flex items-center gap-4 xl:gap-6 shrink-0">
          <div className="hidden xl:flex flex-col items-end leading-tight shrink-0">
            <a
              href="tel:+79831255335"
              className="inline-flex items-center gap-2 font-mono-tech text-lg font-semibold text-[#141C18] hover:text-[#15803D] transition-colors whitespace-nowrap"
            >
              <Phone className="w-5 h-5 text-[#15803D] shrink-0" />
              +7 983 125 53 35
            </a>
            <span className="text-sm sm:text-base text-[#57665E] whitespace-nowrap">
              г. Новосибирск
            </span>
          </div>

          <button
            type="button"
            onClick={onNavigateQuote}
            className="hidden sm:inline-flex items-center justify-center px-6 py-3 text-lg font-medium text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
          >
            Рассчитать проект
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Закрыть меню' : 'Открыть меню'}
            className="md:hidden inline-flex items-center justify-center w-12 h-12 rounded-lg border border-[#DCE2D8] text-[#141C18] hover:bg-[#EEF1EC] transition-colors cursor-pointer"
          >
            {mobileOpen ? <X className="w-7 h-7" /> : <Menu className="w-7 h-7" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-[#DCE2D8] bg-[#F7F8F6] px-4 py-5 space-y-4">
          <nav className="flex flex-col gap-2 text-lg font-medium text-[#35423B]">
            <a
              href="https://avpoliv.ru/"
              target="_top"
              rel="noopener noreferrer"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center gap-2 py-2.5 px-3 rounded-lg border border-[#C6D1C2] bg-white text-[#141C18] hover:border-[#15803D] hover:text-[#15803D] transition-colors"
            >
              <ArrowLeft className="w-5 h-5 shrink-0" />
              <span>На главную</span>
            </a>
            <a
              href="#planner"
              onClick={() => setMobileOpen(false)}
              className="py-2.5 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Конструктор
            </a>
            <a
              href="#solutions"
              onClick={() => setMobileOpen(false)}
              className="py-2.5 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Инжиниринг
            </a>
            <a
              href="#quote"
              onClick={() => setMobileOpen(false)}
              className="py-2.5 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Заявка
            </a>
          </nav>
          <div className="pt-3 border-t border-[#DCE2D8] flex flex-col gap-2.5 px-2 text-base">
            <a
              href="tel:+79831255335"
              className="inline-flex items-center gap-2.5 font-mono-tech text-lg font-semibold text-[#141C18] hover:text-[#15803D]"
            >
              <Phone className="w-5 h-5 text-[#15803D] shrink-0" />
              +7 983 125 53 35
            </a>
            <span className="inline-flex items-center gap-2.5 text-base text-[#57665E]">
              <MapPin className="w-5 h-5 shrink-0" />
              г. Новосибирск
            </span>
            <a
              href="https://avpoliv.ru"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2.5 text-base font-mono-tech text-[#35423B] hover:text-[#15803D]"
            >
              <Globe className="w-5 h-5 shrink-0 text-[#15803D]" />
              avpoliv.ru
            </a>
            <a
              href="mailto:avpoliv@mail.ru"
              className="inline-flex items-center gap-2.5 text-base font-mono-tech text-[#35423B] hover:text-[#15803D]"
            >
              <Mail className="w-5 h-5 shrink-0 text-[#15803D]" />
              avpoliv@mail.ru
            </a>
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onNavigateQuote();
            }}
            className="w-full py-3.5 px-4 text-lg font-medium text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer"
          >
            Рассчитать проект
          </button>
        </div>
      )}
    </header>
  );
}
