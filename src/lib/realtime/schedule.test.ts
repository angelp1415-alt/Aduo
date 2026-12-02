import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoffDelay, createDebouncer } from './schedule';

describe('createDebouncer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('agrupa una rafaga en una sola ejecucion al final de la ventana', () => {
    const fn = vi.fn();
    const d = createDebouncer(fn, 400);
    d.call();
    vi.advanceTimersByTime(300);
    d.call();
    vi.advanceTimersByTime(399);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('cancel evita la ejecucion pendiente', () => {
    const fn = vi.fn();
    const d = createDebouncer(fn, 400);
    d.call();
    d.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('backoffDelay', () => {
  it('crece exponencialmente (aleatorio en 1 = techo del intervalo)', () => {
    const max = () => 1;
    expect(backoffDelay(0, max)).toBe(1000);
    expect(backoffDelay(1, max)).toBe(2000);
    expect(backoffDelay(2, max)).toBe(4000);
    expect(backoffDelay(4, max)).toBe(16000);
  });

  it('esta acotado a 30 s y nunca baja de la mitad', () => {
    expect(backoffDelay(5, () => 1)).toBe(30000);
    expect(backoffDelay(7, () => 1)).toBe(30000);
    expect(backoffDelay(7, () => 0)).toBe(15000);
    expect(backoffDelay(0, () => 0)).toBe(500);
  });

  it('se agota tras 8 intentos y rechaza intentos invalidos', () => {
    expect(backoffDelay(8)).toBeNull();
    expect(backoffDelay(-1)).toBeNull();
    expect(backoffDelay(1.5)).toBeNull();
  });
});
