import { ShieldCheck, X } from 'lucide-react';
import { useEffect } from 'react';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PrivacyPolicyModal({
  isOpen,
  onClose,
}: PrivacyPolicyModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141C18]/60 backdrop-blur-xs p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-title"
      onClick={onClose}
    >
      <div
        className="bg-[#FCFDFB] border border-[#DCE2D8] rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[#DCE2D8] bg-[#F7F8F6] shrink-0">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#DCFCE7] border border-[#86EFAC] flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-5 h-5 text-[#15803D]" />
            </div>
            <div>
              <h2
                id="privacy-policy-title"
                className="font-display text-xl sm:text-2xl font-bold text-[#141C18] leading-snug"
              >
                Политика конфиденциальности
              </h2>
              <p className="text-sm text-[#57665E] mt-0.5">
                В отношении обработки персональных данных на сайте AVpoliv.ru
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть политику конфиденциальности"
            className="w-10 h-10 rounded-lg border border-[#DCE2D8] bg-white text-[#35423B] hover:bg-[#EEF1EC] hover:text-[#141C18] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="px-6 py-6 overflow-y-auto space-y-6 text-sm sm:text-[15px] leading-relaxed text-[#2F3B34]">
          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              1. Общие положения
            </h3>
            <p>
              Настоящая Политика конфиденциальности (далее — Политика) определяет
              порядок обработки и защиты персональных данных пользователей сайта{' '}
              <a
                href="https://avpoliv.ru"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[#15803D] hover:underline"
              >
                avpoliv.ru
              </a>{' '}
              (далее — Оператор,{' '}
              <span className="font-medium text-[#141C18]">
                ИП Пислегин Игорь Александрович, ИНН 421200210339
              </span>
              , сервис «AVpoliv.ru», г. Новосибирск) в соответствии с
              Федеральным законом РФ от 27.07.2006 № 152-ФЗ «О персональных
              данных».
            </p>
            <p>
              Используя сайт и заполняя форму заявки на расчёт системы
              автоматического полива, пользователь подтверждает ознакомление с
              настоящей Политикой и выражает согласие на обработку указанных
              данных на приведённых ниже условиях.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              2. Какие данные могут обрабатываться
            </h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Контактные сведения, которые пользователь добровольно указывает
                в форме заявки: имя, номер телефона, комментарий к участку и
                выбранный тип водоисточника.
              </li>
              <li>
                Параметры плана участка и схема расстановки полива, созданные
                пользователем в интерактивном конструкторе.
              </li>
              <li>
                Локальные технические данные браузера (хранилище{' '}
                <span className="font-mono-tech text-[13px] bg-[#EEF1EC] px-1.5 py-0.5 rounded">
                  localStorage
                </span>
                ), используемые исключительно для автоматического сохранения
                чертежа участка на устройстве пользователя между визитами.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              3. Цели обработки персональных данных
            </h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Подготовка инженерного расчёта, спецификации оборудования и
                предварительной сметы по чертежу пользователя.
              </li>
              <li>
                Обратная связь с пользователем для уточнения параметров участка,
                консультации по монтажу и обслуживанию систем автополива.
              </li>
              <li>
                Обеспечение корректной работы конструктора газона и сохранение
                пользовательских эскизов в браузере.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              4. Хранение, защита и передача данных
            </h3>
            <p>
              Оператор принимает необходимые организационные и технические меры
              для защиты данных от неправомерного доступа, изменения,
              раскрытия или уничтожения. Персональные данные не продаются и не
              передаются третьим лицам, за исключением случаев, прямо
              предусмотренных законодательством РФ.
            </p>
            <p>
              Сайт не используется для навязчивых рекламных рассылок. Схема
              газона из конструктора сохраняется локально в браузере
              пользователя и может быть очищена им самостоятельно в любой момент
              (кнопкой очистки на холсте или через настройки браузера).
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              5. Права пользователя
            </h3>
            <p>
              Пользователь вправе в любой момент запросить сведения об
              обрабатываемых данных, потребовать их уточнения, блокирования или
              удаления, а также отозвать согласие на обработку персональных
              данных. Для этого достаточно направить обращение в свободной форме
              на электронную почту Оператора или позвонить по указанному ниже
              номеру телефона.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base sm:text-lg font-bold text-[#141C18]">
              6. Контакты оператора и обновление Политики
            </h3>
            <div className="bg-[#F7F8F6] border border-[#DCE2D8] rounded-xl p-4 space-y-1.5 text-sm">
              <p className="font-semibold text-[#141C18]">
                ИП Пислегин Игорь Александрович · AVpoliv.ru
              </p>
              <p>
                ИНН:{' '}
                <span className="font-mono-tech font-medium text-[#141C18]">
                  421200210339
                </span>
              </p>
              <p>г. Новосибирск — системы автоматического полива</p>
              <p>
                Телефон:{' '}
                <a
                  href="tel:+79831255335"
                  className="font-mono-tech font-medium text-[#15803D] hover:underline"
                >
                  +7 983 125 53 35
                </a>
              </p>
              <p>
                Электронная почта:{' '}
                <a
                  href="mailto:avpoliv@mail.ru"
                  className="font-mono-tech font-medium text-[#15803D] hover:underline"
                >
                  avpoliv@mail.ru
                </a>
              </p>
              <p>
                Сайт:{' '}
                <a
                  href="https://avpoliv.ru"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono-tech font-medium text-[#15803D] hover:underline"
                >
                  avpoliv.ru
                </a>
              </p>
            </div>
            <p className="text-xs sm:text-sm text-[#57665E] pt-1">
              Оператор вправе обновлять настоящую Политику при изменении работы
              сайта или требований законодательства. Актуальная редакция всегда
              доступна в подвале сайта. Дата обновления: 2026 г.
            </p>
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#DCE2D8] bg-[#F7F8F6] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-sm sm:text-base font-medium text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer"
          >
            Понятно, закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
