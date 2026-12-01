import { Link } from 'react-router-dom'
import { useCart } from '../state/cart.jsx'
import { useToasts } from '../state/toasts.jsx'
import { Price, Stars } from './ui.jsx'

export function ProductCard ({ product, test = 'product-card' }) {
  const cart = useCart()
  const { push } = useToasts()

  const add = () => {
    const { capped } = cart.add(product.id, product.defaultVariantId, 1)

    push(capped ? `You can buy up to 10 of ${product.name}` : `${product.name} added to your cart`, capped ? 'info' : 'success')
  }

  return (
    <article className="card" data-test={test} data-id={product.id}>
      <Link to={`/products/${product.id}`} className="card-media" data-test="product-card-link" tabIndex={-1} aria-hidden="true">
        <img src={product.image} alt="" width="400" height="400" loading="lazy" data-test="product-card-image" />
      </Link>
      <div className="card-body">
        <p className="card-category" data-test="product-card-category">{product.category}</p>
        <h3 className="card-title"><Link to={`/products/${product.id}`} data-test="product-card-name">{product.name}</Link></h3>
        <Stars rating={product.rating} count={product.reviewCount} test="product-card-rating" />
        <div className="card-footer">
          <Price value={product.price} from={product.priceVaries} test="product-card-price" />
          <button type="button" className="btn btn-small" data-test="product-card-add" disabled={!product.inStock} onClick={add} aria-label={product.inStock ? `Add ${product.name} to cart` : `${product.name} is out of stock`}>
            {product.inStock ? 'Add to cart' : 'Out of stock'}
          </button>
        </div>
      </div>
    </article>
  )
}
