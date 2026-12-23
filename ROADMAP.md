# Roadmap

What Sphica intends to do, and not do, over the next twelve months. It is a direction, not a schedule. Most items below are experiments: each is measured before it is adopted, and one that does not help is recorded as not adopted and left out ([#200](https://github.com/iroha924/sphica/issues/200) has the policy).

## Intends to do

**Records**

- Decide how far the agent may withdraw its own decisions and settle conflicts between them, once there are enough of them to measure ([#281](https://github.com/iroha924/sphica/issues/281)).

**The project itself**

- Take pull requests from outside contributors, and make the way they are taken in safer against text written to mislead the reviewer.
- Keep working in both Claude Code and Codex, on macOS, Linux, and Windows.

## Tried or considered, and not adopted

Each issue has the reason. One can come back if that reason changes.

- More checks on saved records ([#209](https://github.com/iroha924/sphica/issues/209)), and other ways to present and order delivered records ([#206](https://github.com/iroha924/sphica/issues/206)).
- Your own fields on records, such as the affected tenant ([#196](https://github.com/iroha924/sphica/issues/196) has the proposal). It shipped as a trial in 0.6.8, and 0.8.0 stopped it because this project had defined no field in nearly three months.
- Showing records again after a subagent compacts ([#244](https://github.com/iroha924/sphica/issues/244)).
- Finding the record a reworded request conflicts with ([#260](https://github.com/iroha924/sphica/issues/260)).
- A queue of decisions that wait for your word ([#214](https://github.com/iroha924/sphica/issues/214)).
- Telling you about merged pull requests not yet taken into Sphica ([#221](https://github.com/iroha924/sphica/issues/221)).

## Does not intend to do

- **No hosted service, account, or telemetry.** The database stays one SQLite file on your machine, and Sphica runs no server that listens.
- **Nothing that needs an API key or extra billing.** Sphica works with the subscription the agent already runs on.
- **No rewriting of records.** A correction is a new record that replaces the old one, and the history stays.
