// @ts-nocheck - fixture file
import { ReactComponent as Logo } from "./logo.svg";
import Mark from "./mark.svg?react";

export function App() {
  return (
    <header>
      <Logo className="logo" />
      <Mark size={16} color="red" />
    </header>
  );
}
