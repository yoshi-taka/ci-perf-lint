// @ts-nocheck - fixture file
import { ReactComponent as Logo } from "./logo.svg";
import Mark from "./mark.svg?react";
import { ReactComponent as _Unused } from "./unused.svg";
export { ReactComponent as ReExported } from "./reexport.svg";

export function App() {
  return (
    <header>
      <Logo />
    </header>
  );
}

export const marks = [Mark];
