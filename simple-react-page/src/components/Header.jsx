// Shows the page title. The text comes in through the `title` prop.
function Header({ title }) {
  return (
    <header className="header">
      <h1>{title}</h1>
    </header>
  )
}

export default Header
