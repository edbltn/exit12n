// Which build of the page this is: the deploy names it (a time and the commit, 70-deploy-the-prototype), the More menu
// shows it small, and every voice record carries it (65-speak-to-the-map/35-record-each-turn.ts), so "which version
// did my phone have" always has an answer. A page run from source says "dev".
export const BUILD_ID: string = ((import.meta.env.VITE_BUILD_ID as string | undefined) ?? "").trim() || "dev";
