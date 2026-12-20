import { Globe, Mail, MapPin, Phone } from 'lucide-react';
import { BrandName } from './BrandName';

interface FooterProps {
  onOpenPrivacyPolicy: () => void;
}

export function Footer({ onOpenPrivacyPolicy }: FooterProps) {
  return (
    <footer className="bg-[#F7F8F6] border-t border-[#DCE2D8] py-12">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-6 text-base sm:text-lg text-[#57665E]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <span className="inline-flex items-center gap-3 font-display font-bold text-2xl sm:text-[26px] text-[#141C18] whitespace-nowrap shrink-0">
              <img
                src="/assets/aistudio/mjf_1a53acd2.jpg"
                alt=""
                aria-hidden="true"
                className="w-12 h-12 sm:w-14 sm:h-14 object-contain mix-blend-multiply shrink-0"
              />
              <BrandName />
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <MapPin className="w-5 h-5 text-[#15803D] shrink-0" />
              г. Новосибирск
            </span>
            <span aria-hidden="true">·</span>
            <a
              href="tel:+79831255335"
              className="inline-flex items-center gap-2 font-mono-tech font-semibold text-[#141C18] hover:text-[#15803D] transition-colors whitespace-nowrap"
            >
              <Phone className="w-5 h-5 text-[#15803D] shrink-0" />
              т. +7 983 125 53 35
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="https://avpoliv.ru"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
            >
              <Globe className="w-5 h-5 text-[#15803D] shrink-0" />
              avpoliv.ru
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="mailto:avpoliv@mail.ru"
              className="inline-flex items-center gap-2 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
            >
              <Mail className="w-5 h-5 text-[#15803D] shrink-0" />
              avpoliv@mail.ru
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-6 shrink-0">
            <a
              href="https://avpoliv.ru/"
              target="_top"
              rel="noopener noreferrer"
              className="hover:text-[#15803D] font-medium text-[#141C18] transition-colors whitespace-nowrap"
            >
              На главную
            </a>
            <a href="#planner" className="hover:text-[#141C18] transition-colors whitespace-nowrap">
              Конструктор
            </a>
            <a href="#solutions" className="hover:text-[#141C18] transition-colors whitespace-nowrap">
              Инжиниринг
            </a>
            <a href="#quote" className="hover:text-[#141C18] transition-colors whitespace-nowrap">
              Заявка
            </a>
            <span className="font-mono-tech text-[#4A5850] whitespace-nowrap">
              © {new Date().getFullYear()}
            </span>
          </div>
        </div>

        <div className="pt-5 border-t border-[#DCE2D8] flex flex-wrap items-center justify-between gap-4 text-sm sm:text-base text-[#57665E]">
          <button
            type="button"
            onClick={onOpenPrivacyPolicy}
            className="text-[#4A5850] hover:text-[#15803D] underline underline-offset-4 decoration-[#9FB3A4] hover:decoration-[#15803D] transition-colors cursor-pointer whitespace-nowrap"
          >
            Политика конфиденциальности
          </button>
          <span className="text-sm text-[#57665E]">
            ИП Пислегин И. А. · ИНН 421200210339 · Обработка данных по 152-ФЗ
          </span>
        </div>
      </div>
    </footer>
  );
}
