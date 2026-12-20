// Keep the copyable text in sync with the visible claim and primary sources.
const button = document.querySelector("#copy-script");
const feedback = document.querySelector("#copy-feedback");
const note = document.querySelector("#script-note");
const quote = document.querySelector("article blockquote");
const sources = [...document.querySelectorAll("article .pair .links a")];

if (button && feedback && note && quote && sources.length === 2) {
  const text = [quote.textContent.trim(), ...sources.map(link =>
    link.textContent.trim() + "\n" + link.href)].join("\n\n");
  button.hidden = false;
  button.addEventListener("click", async () => {
    feedback.textContent = "";
    try {
      await navigator.clipboard.writeText(text);
      note.hidden = true;
      feedback.textContent = "Copied the script and both source links.";
    } catch {
      note.value = text;
      note.hidden = false;
      note.focus();
      note.select();
      feedback.textContent = "Copy the selected text below using your device’s Copy command.";
    }
  });
}
