import { Link } from 'react-router-dom'
import { ProductCard } from '../components/ProductCard.jsx'
import { ErrorState, ProductCardSkeleton } from '../components/ui.jsx'
import { plural } from '../lib/format.js'
import { useLoad, useTitle } from '../lib/hooks.js'

export function Home () {
  useTitle(null)

  const featured = useLoad('/api/featured')
  const categories = useLoad('/api/categories')

  return (
    <div className="home">
      <section className="hero" data-test="home-hero">
        <div className="hero-copy">
          <p className="eyebrow">Autumn collection</p>
          <h1 data-test="home-hero-title">Gear for every trail</h1>
          <p className="lead">Layers, shelters and camp kitchens tested by our guides from the Cascades to the Sierra. Free standard shipping on orders over $100.</p>
          <div className="hero-actions">
            <Link to="/products" className="btn btn-large" data-test="home-hero-cta">Shop all gear</Link>
            <Link to="/journal" className="btn btn-large btn-ghost" data-test="home-hero-journal">Read the Journal</Link>
          </div>
        </div>
        <img className="hero-art" src="/images/hero.svg" alt="" width="1600" height="700" />
      </section>

      <section className="section" data-test="home-featured" aria-labelledby="featured-title">
        <div className="section-head">
          <h2 id="featured-title">Featured gear</h2>
          <Link to="/products" data-test="home-featured-all">View all</Link>
        </div>
        {featured.status === 'loading' && (
          <div className="grid" data-test="home-featured-loading" aria-busy="true">
            {Array.from({ length: 8 }, (_, i) => <ProductCardSkeleton key={i} />)}
          </div>
        )}
        {featured.status === 'error' && <ErrorState test="home-featured-error" retryTest="home-featured-retry" message="Featured products are unavailable right now." onRetry={featured.reload} />}
        {featured.status === 'ready' && (
          <div className="grid" data-test="home-featured-grid">
            {featured.data.items.map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
        )}
      </section>

      <section className="section" data-test="home-categories" aria-labelledby="categories-title">
        <div className="section-head"><h2 id="categories-title">Shop by category</h2></div>
        {categories.status === 'error' && <ErrorState test="home-categories-error" retryTest="home-categories-retry" onRetry={categories.reload} />}
        {categories.status === 'ready' && (
          <div className="category-grid">
            {categories.data.items.map((c) => (
              <Link key={c.name} to={`/products?category=${encodeURIComponent(c.name)}`} className="category-tile" data-test="home-category" data-id={c.name}>
                <img src={c.image} alt="" width="800" height="500" loading="lazy" />
                <span className="category-name">{c.name}</span>
                <span className="category-count" data-test="home-category-count">{plural(c.count, 'product')}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
