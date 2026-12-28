// Contas longas feitas aos poucos, para nenhum quadro do jogo esperar por elas. Quem faz a conta é um gerador:
// cada `yield` é um ponto em que dá para parar e continuar no quadro seguinte.

/** `yield NEXT_FRAME`: o resto só no próximo quadro, mesmo que ainda sobre tempo neste. */
export const NEXT_FRAME = Symbol('próximo quadro');

/** Faz tudo de uma vez. */
export function finish(steps) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
