import React from 'react'

function Counter ({ count, increment }) {
  return <p onClick={increment}>count: {count}</p>
}

const mapStateToProps = (state) => ({ count: state.count })
const connect = (mapState) => (component) => component
const withRouter = (component) => component

export default withRouter(connect(mapStateToProps)(Counter))
