// @ts-nocheck - fixture file
import { ReactComponent as Logo } from "./logo.svg";
import Mark from "./mark.svg?react";
import FuncIcon from "./func.svg?react";
import CondIcon from "./cond.svg?react";

function IconButton({ icon: Icon }) {
  return <Icon className="icon" />;
}

export function App({ ready }: { ready: boolean }) {
  return (
    <header>
      <Logo className="logo" />
      <Mark size={16} color="red" />
      <IconButton icon={FuncIcon} />
      <IconButton icon={ready ? CondIcon : FuncIcon} />
      <IconButton icon={CondIcon ?? FuncIcon} />
    </header>
  );
}
