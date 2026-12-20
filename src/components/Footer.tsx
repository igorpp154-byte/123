import { Globe, Mail, MapPin, Phone } from 'lucide-react';

export function Footer() {
  return (
    <footer className="bg-[#F7F8F6] border-t border-[#DCE2D8] py-8">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#57665E]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5 font-display font-bold text-sm text-[#141C18] whitespace-nowrap shrink-0">
            <img
              src="/assets/aistudio/mjf_1a53acd2.jpg"
              alt=""
              aria-hidden="true"
              className="w-6 h-6 object-contain mix-blend-multiply shrink-0"
            />
            <span>AVpoliv.ru</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <MapPin className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            г. Новосибирск
          </span>
          <span aria-hidden="true">·</span>
          <a
            href="tel:+79831255335"
            className="inline-flex items-center gap-1 font-mono-tech font-medium text-[#141C18] hover:text-[#15803D] transition-colors whitespace-nowrap"
          >
            <Phone className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            т. +7 983 125 53 35
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="https://avpoliv.ru"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            avpoliv.ru
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="mailto:avpoliv@mail.ru"
            className="inline-flex items-center gap-1 font-mono-tech text-[#35423B] hover:text-[#15803D] transition-colors whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
            avpoliv@mail.ru
          </a>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <a href="#planner" className="hover:text-[#141C18] transition-colors">
            Конструктор
          </a>
          <a href="#solutions" className="hover:text-[#141C18] transition-colors">
            Инжиниринг
          </a>
          <a href="#quote" className="hover:text-[#141C18] transition-colors">
            Заявка
          </a>
          <span className="font-mono-tech text-[#4A5850]">
            © {new Date().getFullYear()}
          </span>
        </div>
      </div>
    </footer>
  );
}
