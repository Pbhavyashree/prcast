import Link from "next/link";
import { getDb } from "@/db/client";
import { NewWalkthrough } from "@/components/NewWalkthrough";
import { recentPublic } from "@/server/walkthroughs";

export const dynamic = "force-dynamic";

export default async function Home() {
  const recent = await recentPublic(await getDb()).catch(() => []);
  const appSlug = process.env.GITHUB_APP_SLUG;
  return (
    <>
      <section className="hero">
        <h1>Hear a pull request before you read it.</h1>
        <p className="lede">
          Paste a GitHub pull request. PRcast explains it out loud in about two minutes, highlighting each piece of code as
          it talks, and flags the parts a reviewer shouldn&apos;t skim.
        </p>
        <NewWalkthrough />
        {appSlug && (
          <p className="formnote">
            For private repositories,{" "}
            <a href={`https://github.com/apps/${appSlug}/installations/new`}>install the GitHub App</a>: every new pull
            request gets a walkthrough link as a comment.
          </p>
        )}
      </section>

      <section id="how" aria-labelledby="how-title">
        <h2 id="how-title" className="sr-only">How it works</h2>
        <ol className="demo-strip">
          <li className="step">
            <span className="n">1</span>
            <h3>Reads the diff, line by line</h3>
            <p>Every changed line is numbered. Lockfiles, build output and snapshots are left out.</p>
          </li>
          <li className="step">
            <span className="n">2</span>
            <h3>Writes chapters in reading order</h3>
            <p>Data model, then logic, then API and UI, then tests, with risky changes called out.</p>
          </li>
          <li className="step">
            <span className="n">3</span>
            <h3>Checks every chapter against the code</h3>
            <p>A chapter that points at lines the pull request didn&apos;t change is dropped before you hear it.</p>
          </li>
        </ol>
      </section>

      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <h2 id="recent-title" style={{ fontSize: "1.1rem" }}>Recently narrated</h2>
          <ul>
            {recent.map((r) => (
              <li key={r.id}>
                <Link href={`/w/${r.id}`}>
                  <span className="mono muted">{r.owner}/{r.repo}#{r.prNumber}</span>
                  <span className="t">{r.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
