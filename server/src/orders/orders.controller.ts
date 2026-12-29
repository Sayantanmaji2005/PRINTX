import {
  Controller,
  Get,
  Post,
  Body,
  Param,
} from '@nestjs/common';
import { OrdersService, CalculatePriceDto, CreateOrderDto } from './orders.service';
import { Public } from '../common/decorators/public.decorator';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Public()
  @Post('calculate-price')
  async calculatePrice(@Body() dto: CalculatePriceDto) {
    const calculation = await this.ordersService.calculatePrice(dto);
    return {
      message: 'Price calculation retrieved',
      data: calculation,
    };
  }

  @Public()
  @Post()
  async createOrder(@Body() dto: CreateOrderDto) {
    const order = await this.ordersService.createOrder(dto);
    return {
      message: 'Order created successfully. Ready for UPI Payment.',
      data: order,
    };
  }

  @Public()
  @Get(':orderNumber')
  async getOrder(@Param('orderNumber') orderNumber: string) {
    const order = await this.ordersService.getOrderByNumber(orderNumber);
    return {
      message: 'Order details retrieved',
      data: order,
    };
  }

  @Public()
  @Post(':orderNumber/razorpay-order')
  async createRazorpayOrder(@Param('orderNumber') orderNumber: string) {
    const data = await this.ordersService.createRazorpayOrder(orderNumber);
    return {
      message: 'Razorpay order created successfully',
      data,
    };
  }

  @Public()
  @Post(':orderNumber/razorpay-verify')
  async verifyRazorpayPayment(
    @Param('orderNumber') orderNumber: string,
    @Body()
    body: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    },
  ) {
    const order = await this.ordersService.verifyRazorpayPayment(
      orderNumber,
      body,
    );
    return {
      message: 'Razorpay payment verified and sent to printer queue',
      data: order,
    };
  }

  @Public()
  @Post(':orderNumber/cod')
  async confirmCodOrder(@Param('orderNumber') orderNumber: string) {
    const order = await this.ordersService.confirmCodOrder(orderNumber);
    return {
      message: 'COD order confirmed and sent to Xerox shop printer queue',
      data: order,
    };
  }

  @Public()
  @Post(':orderNumber/pay-simulate')
  async paySimulate(
    @Param('orderNumber') orderNumber: string,
    @Body() body: { transactionId?: string },
  ) {
    const order = await this.ordersService.markOrderPaid(
      orderNumber,
      body?.transactionId,
    );
    return {
      message: 'Payment verified and sent to Xerox shop printer queue',
      data: order,
    };
  }
}
