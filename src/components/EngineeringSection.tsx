export function EngineeringSection() {
  return (
    <section
      id="solutions"
      className="py-14 sm:py-20 border-b border-[#DCE2D8] bg-white"
    >
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl mb-10">
          <p className="text-xs font-medium text-[#15803D] mb-2">
            Инженерный подход
          </p>
          <h2
            className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#141C18]"
            style={{ textWrap: 'balance' }}
          >
            От вашего чертежа — к гидравлическому расчёту и монтажу за 3 дня
          </h2>
        </div>

        {/* Asymmetric Bento Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Card 01 (col-span-7) */}
          <div className="lg:col-span-7 border border-[#DCE2D8] rounded-xl overflow-hidden bg-[#F7F8F6] grid grid-cols-1 md:grid-cols-2">
            <div className="p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#141C18] mb-3">
                  01. Роторные и веерные зоны без «сухих пятен»
                </h3>
                <p className="text-sm leading-relaxed text-[#425048]">
                  Подбираем радиус и сектор форсунок под реальные границы вашего
                  плана. Струи соседних дождевателей перекрывают друг друга
                  строго от корпуса до корпуса, исключая перелив на террасы и
                  дорожки.
                </p>
              </div>

              <div className="pt-6 mt-6 border-t border-[#DCE2D8] grid grid-cols-2 gap-4">
                <div>
                  <div className="font-mono-tech text-base font-semibold text-[#141C18]">
                    2.1–15.0 м
                  </div>
                  <div className="text-xs text-[#57665E]">
                    Радиус действия форсунок
                  </div>
                </div>
                <div>
                  <div className="font-mono-tech text-base font-semibold text-[#141C18]">
                    10–15 см
                  </div>
                  <div className="text-xs text-[#57665E]">
                    Выдвижение штока над газоном
                  </div>
                </div>
              </div>
            </div>

            <div className="min-h-[240px] bg-[#E6EBE3]">
              <img
                src="/src/assets/images/system_sprinkler_detail_1797501486476.jpg"
                alt="Выдвижной роторный дождеватель в работе на газоне"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          {/* Card 02 (col-span-5) */}
          <div className="lg:col-span-5 border border-[#DCE2D8] rounded-xl overflow-hidden bg-[#F7F8F6] flex flex-col">
            <div className="h-52 bg-[#E6EBE3]">
              <img
                src="/src/assets/images/smart_controller_hub_1797501487660.jpg"
                alt="Погодный контроллер и коллектор электромагнитных клапанов"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#141C18] mb-2.5">
                  02. Погодная автоматика и управление со смартфона
                </h3>
                <p className="text-sm leading-relaxed text-[#425048]">
                  Контроллер корректирует расписание полива по локальному
                  прогнозу осадков и датчику влажности почвы — газон получает
                  норму влаги без ручного вмешательства.
                </p>
              </div>
            </div>
          </div>

          {/* Bottom 2 asymmetrical technical items */}
          <div className="lg:col-span-5 border border-[#DCE2D8] rounded-xl p-6 sm:p-7 bg-[#F7F8F6]">
            <h3 className="font-display text-lg font-bold text-[#141C18] mb-2.5">
              03. Деление на гидравлические линии
            </h3>
            <p className="text-sm leading-relaxed text-[#425048]">
              Дебет вашей скважины или водопровода определяет количество зон.
              Электромагнитные клапаны включают линии поочерёдно, чтобы давление
              оставалось стабильным на каждом дождевателе.
            </p>
          </div>

          <div className="lg:col-span-7 border border-[#DCE2D8] rounded-xl p-6 sm:p-7 bg-[#F7F8F6] flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="max-w-lg">
              <h3 className="font-display text-lg font-bold text-[#141C18] mb-2">
                04. Аккуратный монтаж и зимняя консервация
              </h3>
              <p className="text-sm leading-relaxed text-[#425048]">
                На готовом газоне аккуратно подрезаем дёрн и укладываем обратно
                после засыпки траншеи — через 10–14 дней следов прокладки не
                остаётся. Осенью продуваем магистрали компрессором.
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <div className="font-mono-tech text-2xl font-bold text-[#15803D]">
                3 дня
              </div>
              <div className="text-xs text-[#57665E]">
                Средний срок монтажа под ключ
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
