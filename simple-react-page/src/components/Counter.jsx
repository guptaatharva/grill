import { useState } from 'react'

// Counts questions answered in a practice viva.
// Calling setCount stores the new value and makes React render this component again.
function Counter() {
  const [count, setCount] = useState(0)

  return (
    <section className="card counter">
      <h2>Questions answered</h2>
      <p className="count" aria-live="polite">{count}</p>
      <div className="buttons">
        {/* Bonus: never goes below zero */}
        <button onClick={() => setCount((c) => Math.max(0, c - 1))} disabled={count === 0}>
          Decrease
        </button>
        <button onClick={() => setCount((c) => c + 1)}>Increase</button>
        <button onClick={() => setCount(0)} disabled={count === 0}>
          Reset
        </button>
      </div>
    </section>
  )
}

export default Counter
