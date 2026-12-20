import { Globe, Mail, MapPin, Menu, Phone, X } from 'lucide-react';
import { useState } from 'react';

interface HeaderProps {
  onNavigateQuote: () => void;
}

export function Header({ onNavigateQuote }: HeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 bg-[#F7F8F6]/95 backdrop-blur-sm border-b border-[#DCE2D8]">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        <a
          href="#top"
          className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[#141C18] whitespace-nowrap shrink-0"
        >
          <img
            src="/assets/aistudio/mjf_1a53acd2.jpg"
            alt=""
            aria-hidden="true"
            className="w-8 h-8 object-contain mix-blend-multiply shrink-0"
          />
          <span>AVpoliv.ru</span>
        </a>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4A5850]">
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

        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden lg:flex flex-col items-end leading-tight shrink-0">
            <a
              href="tel:+79831255335"
              className="inline-flex items-center gap-1.5 font-mono-tech text-sm font-semibold text-[#141C18] hover:text-[#15803D] transition-colors whitespace-nowrap"
            >
              <Phone className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
              +7 983 125 53 35
            </a>
            <span className="text-[11px] text-[#57665E] whitespace-nowrap">
              г. Новосибирск
            </span>
          </div>

          <button
            type="button"
            onClick={onNavigateQuote}
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
          >
            Рассчитать проект
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Закрыть меню' : 'Открыть меню'}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#DCE2D8] text-[#141C18] hover:bg-[#EEF1EC] transition-colors cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-[#DCE2D8] bg-[#F7F8F6] px-4 py-4 space-y-3">
          <nav className="flex flex-col gap-2 text-sm font-medium text-[#35423B]">
            <a
              href="#planner"
              onClick={() => setMobileOpen(false)}
              className="py-2 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Конструктор
            </a>
            <a
              href="#solutions"
              onClick={() => setMobileOpen(false)}
              className="py-2 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Инжиниринг
            </a>
            <a
              href="#quote"
              onClick={() => setMobileOpen(false)}
              className="py-2 px-2 rounded-md hover:bg-[#EEF1EC]"
            >
              Заявка
            </a>
          </nav>
          <div className="pt-2 border-t border-[#DCE2D8] flex flex-col gap-1.5 px-2 text-sm">
            <a
              href="tel:+79831255335"
              className="inline-flex items-center gap-2 font-mono-tech font-semibold text-[#141C18] hover:text-[#15803D]"
            >
              <Phone className="w-4 h-4 text-[#15803D] shrink-0" />
              +7 983 125 53 35
            </a>
            <span className="inline-flex items-center gap-2 text-xs text-[#57665E]">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              г. Новосибирск
            </span>
            <a
              href="https://avpoliv.ru"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-xs font-mono-tech text-[#35423B] hover:text-[#15803D]"
            >
              <Globe className="w-3.5 h-3.5 shrink-0 text-[#15803D]" />
              avpoliv.ru
            </a>
            <a
              href="mailto:avpoliv@mail.ru"
              className="inline-flex items-center gap-2 text-xs font-mono-tech text-[#35423B] hover:text-[#15803D]"
            >
              <Mail className="w-3.5 h-3.5 shrink-0 text-[#15803D]" />
              avpoliv@mail.ru
            </a>
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onNavigateQuote();
            }}
            className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer"
          >
            Рассчитать проект
          </button>
        </div>
      )}
    </header>
  );
}
