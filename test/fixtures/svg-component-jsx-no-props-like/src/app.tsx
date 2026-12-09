// @ts-nocheck - fixture file
import { ReactComponent as Logo } from "./logo.svg";
import Mark from "./mark.svg?react";
import { ReactComponent as _Unused } from "./unused.svg";
import IntrinsicIcon from "./intrinsic.svg?react";
export { ReactComponent as ReExported } from "./reexport.svg";

export function App() {
  return (
    <header>
      <Logo />
      <div data-icon={IntrinsicIcon} />
    </header>
  );
}

export const marks = [Mark];
