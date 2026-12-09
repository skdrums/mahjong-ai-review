import { useCallback, useState } from 'react';

/** ブラウザが覚えておく on/off(localStorage)。同じ画面の中で使う分には、覚えるのは次に開いた時のため */
export function useStored(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    const v = localStorage.getItem(key);
    return v == null ? initial : v === '1';
  });
  const set = useCallback((v: boolean) => { localStorage.setItem(key, v ? '1' : '0'); setValue(v); }, [key]);
  return [value, set];
}
