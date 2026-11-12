import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import Home from "./page";

describe("Home Page", () => {
  it("renders Halo protocol title and security envelope badge", () => {
    render(<Home />);
    expect(screen.getByRole("heading", { name: "Halo", level: 1 })).toBeDefined();
    expect(
      screen.getByText(/Post-Quantum Security Envelope Active/i)
    ).toBeDefined();
  });
});
